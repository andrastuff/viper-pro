import { DetailedToolError } from "../tools/os/tool-error.js";
export interface Admission { reserve(): () => void }
/** Process-local aggregate limits supplement per-workspace limits; uncertain cleanup retains its slot. */
export class ResourceGate implements Admission {
  private used = 0;
  constructor(private readonly name: string, private readonly max: number) {}
  reserve() {
    if (this.used >= this.max) throw new DetailedToolError(this.name + " limit reached", `Global capacity ${this.max} is occupied. Wait for completion or close an owned idle resource.`);
    this.used++; let released = false;
    return () => { if (!released) { released = true; this.used--; } };
  }
  get active() { return this.used; }
}
