import path from "node:path";
import fs from "node:fs/promises";
import { workspacePath } from "../tools/os/workspace.js";
export function projectId(value: string) {
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(value)) throw new Error("Invalid Python project ID"); return value;
}
export class PythonPaths {
  constructor(readonly workspace: string, readonly backend: "native" | "docker") {}
  catalog() { return workspacePath(this.workspace, path.join(".viper", "python", this.backend)); }
  async project(project: string) {
    const directory = await workspacePath(this.workspace, path.join(".viper", "python", this.backend, projectId(project)));
    return directory;
  }
  async taskDirectory(project: string) {
    const directory = await workspacePath(this.workspace, path.join("projects", projectId(project)));
    await fs.mkdir(directory, { recursive: true }); return directory;
  }
  async generation(project: string, generation: string) {
    if (!/^[0-9a-f-]{36}$/.test(generation)) throw new Error("Invalid environment generation");
    return workspacePath(this.workspace, path.join(await this.project(project), generation));
  }
  async runtimePath(file: string) {
    const canonical = await workspacePath(this.workspace, file);
    return this.backend === "native" ? canonical : "/workspace/" + path.relative(await fs.realpath(this.workspace), canonical).replace(/\\/g, "/");
  }
  async python(project: string, generation: string) {
    const directory = await this.generation(project, generation);
    const suffix = this.backend === "native" && process.platform === "win32" ? "Scripts/python.exe" : "bin/python";
    return (await this.runtimePath(directory)) + (this.backend === "native" ? path.sep : "/") + suffix;
  }
}
