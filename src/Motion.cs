using System;
using System.Collections.Generic;
using System.Globalization;

namespace MuscleCat {
    // Each bridge starts one sample after the neutral pose and ends one
    // sample before the new loop. The same samples play backwards on exit.
    internal sealed class Motion {
        public const int Rate = 30;
        public static readonly Dictionary<string, int> Frames = new Dictionary<string, int> {
            {"idle",96}, {"left",32}, {"right",32}, {"curl",72},
            {"to-left",11}, {"to-right",14}, {"to-curl",11}
        };

        public string Clip { get; private set; }
        public int Index { get; private set; }
        public bool Automatic { get; private set; }
        public string Choice { get { return Automatic ? "auto" : wanted; } }
        public string File { get { return Key(Clip, Index); } }
        public static string Key(string clip, int index) {
            return clip + "/" + index.ToString("000", CultureInfo.InvariantCulture) + ".png";
        }

        string wanted = "idle";
        int bridge, loops, resting;
        bool exerciseNext;
        public Motion() {
            Clip = "idle";
            Automatic = true;
        }

        public void Choose(string action) {
            if (action != "auto" && action != "idle" && action != "left" &&
                action != "right" && action != "curl") throw new ArgumentException("Unknown action");
            Automatic = action == "auto";
            wanted = Automatic ? "idle" : action;
            resting = 0;
        }

        // Use distance in fractions of the image width, matching the
        // orthographic projection of the planted foot in model/actions.py.
        public double Tick(double spaceLeft, double spaceRight) {
            if (bridge != 0) {
                Index += bridge;
                if (Index < 0 || Index == Frames[Clip]) {
                    Clip = bridge < 0 ? "idle" : Clip.Substring(3);
                    bridge = Index = loops = resting = 0;
                }
                return 0;
            }
            if (Clip == "idle") {
                if (wanted == "idle") {
                    Index = (Index + 1) % Frames["idle"];
                    if (Index != 0 || !Automatic || ++resting < 2) return 0;
                    wanted = exerciseNext ? "curl" : (spaceLeft >= spaceRight ? "left" : "right");
                    exerciseNext = !exerciseNext;
                }
                // For a manual command, settle through the shorter part
                // of the breathing loop instead of snapping the head.
                if (Index != 0) {
                    int end = Frames["idle"];
                    Index = Index <= end/2 ? Math.Max(0,Index-2) : Math.Min(end,Index+2) % end;
                    return 0;
                }
                bridge = 1;
                Clip = "to-" + wanted;
                return 0;
            }
            double step = 0;
            if (Clip != "curl") {
                double stride = 156.0 / 920 * Math.Sin(51 * Math.PI / 180);
                step = (Clip == "left" ? -1 : 1) * stride / Frames[Clip];
                if (step < -spaceLeft || step > spaceRight) {
                    step = Math.Max(-spaceLeft, Math.Min(step,spaceRight));
                    if (wanted == Clip) wanted = "idle";
                }
            }
            if (++Index == Frames[Clip]) {
                ++loops;
                Index = 0;
                if (Automatic && loops >= (Clip == "curl" ? 2 : 6)) wanted = "idle";
                if (wanted != Clip) {
                    Clip = "to-" + Clip;
                    Index = Frames[Clip] - 1;
                    bridge = -1;
                }
            }
            return step;
        }
    }
}
