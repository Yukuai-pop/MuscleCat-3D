using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;

namespace MuscleCat {
    // Cache only the current scale. One DIB per frame, one shared memory DC.
    internal sealed class Surface : IDisposable {
        [StructLayout(LayoutKind.Sequential, Pack=1)]
        struct Blend { public byte op, flags, opacity, alpha; }

        [StructLayout(LayoutKind.Sequential)]
        struct Header {
            public int size, width, height;
            public ushort planes, bits;
            public int compression, bytes, xppm, yppm, colors, important;
        }

        [DllImport("gdi32.dll",SetLastError=true)]
        static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll",SetLastError=true)]
        static extern IntPtr CreateDIBSection(IntPtr dc,ref Header header,int usage,
            out IntPtr bits,IntPtr section,int offset);
        [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc,IntPtr bitmap);
        [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
        [DllImport("user32.dll",SetLastError=true)]
        static extern bool UpdateLayeredWindow(IntPtr hwnd,IntPtr target,ref Point pos,
            ref Size size,IntPtr dc,ref Point origin,int colorKey,ref Blend blend,int flags);

        readonly Dictionary<string,IntPtr> frames = new Dictionary<string,IntPtr>();
        readonly int side;
        IntPtr dc;
        public Surface(int side) {
            this.side = side;
            dc = CreateCompatibleDC(IntPtr.Zero);
            if (dc == IntPtr.Zero) throw new Win32Exception();
        }

        public static Bitmap Decode(string name) {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)) {
                if (stream == null) throw new FileNotFoundException("Missing frame " + name);
                using (Bitmap input = new Bitmap(stream)) {
                    if (input.Width != 320 || input.Height != 320 ||
                        input.GetPixel(0,0).A != 0 || input.GetPixel(160,160).A < 200)
                        throw new InvalidDataException(name);
                    return input.Clone(new Rectangle(0,0,320,320),PixelFormat.Format32bppPArgb);
                }
            }
        }

        public IntPtr Frame(string name) {
            IntPtr bitmap, bits;
            if (frames.TryGetValue(name,out bitmap)) return bitmap;
            Header info = new Header { size=40, width=side, height=-side, planes=1, bits=32 };
            bitmap = CreateDIBSection(dc,ref info,0,out bits,IntPtr.Zero,0);
            if (bitmap == IntPtr.Zero) throw new Win32Exception();
            try {
                using (Bitmap source = Decode(name))
                using (Bitmap canvas = new Bitmap(side,side,side*4,PixelFormat.Format32bppPArgb,bits))
                using (Graphics g = Graphics.FromImage(canvas))
                using (GraphicsPath path = new GraphicsPath()) {
                    g.Clear(Color.Transparent);
                    path.AddEllipse(side*.28f, side*.875f, side*.45f, side*.069f);
                    using (PathGradientBrush brush = new PathGradientBrush(path)) {
                        brush.CenterColor = Color.FromArgb(81,48,29,15);
                        brush.SurroundColors = new Color[]{Color.Transparent};
                        g.FillPath(brush,path);
                    }
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode = PixelOffsetMode.Half;
                    g.DrawImage(source,0,0,side,side);
                }
                frames.Add(name,bitmap);
                return bitmap;
            } catch {
                DeleteObject(bitmap);
                throw;
            }
        }

        public void Present(IntPtr window,string name,Point pos) {
            IntPtr old = SelectObject(dc,Frame(name));
            if (old == IntPtr.Zero) throw new Win32Exception();
            try {
                Point origin = Point.Empty;
                Size size = new Size(side,side);
                Blend blend = new Blend { opacity=255, alpha=1 };
                if (!UpdateLayeredWindow(window,IntPtr.Zero,ref pos,ref size,dc,ref origin,0,ref blend,2))
                    throw new Win32Exception();
            } finally { SelectObject(dc,old); }
        }

        public void Dispose() {
            foreach (IntPtr bitmap in frames.Values) DeleteObject(bitmap);
            frames.Clear();
            if (dc != IntPtr.Zero) DeleteDC(dc);
            dc = IntPtr.Zero;
        }
    }
}
