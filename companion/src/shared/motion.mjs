// Enter through a turn or a sequence of poses, then retrace it on exit.
export class Motion {
  constructor(clips) {
    this.clips = clips;
    this.enter('idle');
  }
  enter(id) {
    this.id = id;
    this.index = this.hold = 0;
    this.returning = false;
  }
  tick(request) {
    const {kind,frames,bridge} = this.clips.get(this.id);
    const exit = request !== this.id;
    if (kind === 'idle') {
      if (!exit) this.index = (this.index + 1) % frames;
      else if (!this.index) this.enter(request);
      else if (this.index <= frames/2) this.index = Math.max(0,this.index-2);
      else this.index = Math.min(frames,this.index+2) % frames;
      return 0;
    }
    if (kind === 'cycle' && !this.returning) {
      const walk = this.index >= bridge && this.id.startsWith('walk_');
      const dir = this.id === 'walk_L' ? -1 : 1;
      if (++this.index === frames) {
        this.index = exit ? bridge-1 : bridge;
        this.returning = exit;
      }
      return walk ? dir * (156 / 920) * Math.sin(51*Math.PI/180) / (frames-bridge) : 0;
    }
    if (kind === 'pose' && !this.returning) {
      if (this.index < frames-1) this.index++;
      else if (exit || ++this.hold >= (this.id === 'sleep' ? 180 : 10)) {
        this.returning = true;
        this.hold = 0;
      }
      return 0;
    }
    // Repeat only the exercise portion, keeping the bench and weight in place.
    if (!exit && (this.id === 'bench_press' || this.id === 'squat') &&
        this.index === Math.ceil(frames*(this.id === 'bench_press' ? .56 : .42))) {
      this.returning = false;
    } else if (--this.index < 0) this.enter('idle');
    return 0;
  }
}
