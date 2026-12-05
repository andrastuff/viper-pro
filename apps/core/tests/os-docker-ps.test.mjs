import test from "node:test";
import assert from "node:assert/strict";
import { listDockerContainers } from "../src/tools/os/docker.ts";

/**
 * Regression: `os_docker_ps` used `--format '{{json .}}'` and JSON.parse per line.
 * The shell capture caps stdout (16 KiB by default) and elides the middle with a
 * "\n[... N bytes omitted ...]\n" marker, so any busy host produced an unparsable
 * line and the whole tool failed with EXECUTION_FAILED ("Unterminated string in
 * JSON"). Longer `docker ps` output only made it worse.
 *
 * The list handler now asks Docker for a compact tab separated table and parses
 * defensively: rows cut by the capture are skipped, the rest still reaches the model.
 */

const row = (id, names, image, status, state, ports) => [id, names, image, status, state, ports].join("\t");

const fake = (result) => async () => ({ command: "docker", exitCode: 0, stderr: "", timedOut: false, durationMs: 1, ...result });

test("os_docker_ps parses a plain tab separated listing", async () => {
  const stdout = [
    row("6c276e1f1ccf", "docs-fe-1", "ghcr.io/devduluin/docs-fe:efb0cc7", "Up 39 minutes (healthy)", "running", "8080/tcp"),
    row("54de3a54f36d", "portainer", "portainer/portainer-ce:lts", "Up 10 hours", "running", "0.0.0.0:9443->9443/tcp"),
  ].join("\n");

  const result = await listDockerContainers(true, fake({ stdout }));

  assert.equal(result.available, true);
  assert.equal(result.totalCount, 2);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.containers[0], {
    id: "6c276e1f1ccf", names: "docs-fe-1", image: "ghcr.io/devduluin/docs-fe:efb0cc7",
    status: "Up 39 minutes (healthy)", state: "running", ports: "8080/tcp",
  });
  assert.equal(result.containers[1].names, "portainer");
});

test("os_docker_ps keeps an empty ports column and ignores blank lines", async () => {
  const stdout = `\n${row("abc123def456", "svc", "img:1", "Up 1 hour", "running", "")}\n\n`;

  const result = await listDockerContainers(false, fake({ stdout }));

  assert.equal(result.totalCount, 1);
  assert.equal(result.containers[0].ports, "");
});

test("os_docker_ps survives truncated output instead of throwing", async () => {
  const head = row("aaaa11112222", "web-1", "nginx:1", "Up 2 hours (healthy)", "running", "80/tcp");
  const tail = row("bbbb33334444", "api-1", "node:22", "Up 1 hour", "running", "0.0.0.0:3000->3000/tcp");
  // What the capture produces when stdout exceeds the limit: head, marker, tail.
  const stdout = [head, "", "[... 26845 bytes omitted ...]", "", tail].join("\n");

  const result = await listDockerContainers(true, fake({ stdout, truncated: true }));

  assert.equal(result.available, true);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.containers.map(c => c.names), ["web-1", "api-1"]);
});

test("os_docker_ps skips a row cut mid-line by truncation", async () => {
  const head = row("aaaa11112222", "web-1", "nginx:1", "Up 2 hours", "running", "80/tcp");
  const cut = 'cccc55556666\tgarbled-1\tpostgres:17-alpine\tUp 9 hou';
  const stdout = [head, "", "[... 900 bytes omitted ...]", "", cut].join("\n");

  const result = await listDockerContainers(true, fake({ stdout, truncated: true }));

  assert.equal(result.available, true);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.containers.map(c => c.names), ["web-1"]);
});

test("os_docker_ps reports an unavailable daemon without throwing", async () => {
  const result = await listDockerContainers(true, fake({ exitCode: 1, stdout: "" }));

  assert.equal(result.available, false);
  assert.equal(result.totalCount, 0);
  assert.deepEqual(result.containers, []);
  assert.match(result.error, /unavailable/i);
});