import assert from "node:assert/strict";
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { parseEnv } from "node:util";
import { registerGitHubApp } from "../bin/register.mjs";

test("manifest approval saves only editor credentials and resumes an existing registration", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "vpie-registration-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const pem = privateKey.export({ type: "pkcs1", format: "pem" });
  let exchanges = 0;
  const fixture = {
    rest: {
      users: {
        getByUsername: async ({ username }) => {
          assert.equal(username, "NotesOrg");
          return { data: { type: "Organization" } };
        },
      },
      apps: {
        createFromManifest: async ({ code }) => {
          assert.equal(code, "example-code");
          exchanges++;
          return {
            data: {
              owner: { login: "NotesOrg" },
              slug: "notes-reader-editor",
              id: 7,
              pem,
              client_secret: "unused",
            },
          };
        },
      },
    },
  };
  const { url, envFile, server } = await registerGitHubApp("NotesOrg/notes", root, fixture);
  t.after(() => server.close());
  const page = await fetch(url);
  const cookie = page.headers.get("set-cookie").split(";")[0];
  const html = await page.text();
  const action = new URL(html.match(/<form method="post" action="([^"]+)"/)[1]);
  assert.equal(
    action.origin + action.pathname,
    "https://github.com/organizations/NotesOrg/settings/apps/new",
  );
  const manifest = JSON.parse(
    html
      .match(/name="manifest" value="([^"]+)"/)[1]
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&"),
  );
  assert.deepEqual(manifest.default_permissions, { contents: "write", pull_requests: "write" });
  assert.equal(manifest.url, "https://github.com/NotesOrg/notes");
  assert.equal(manifest.public, false);
  // GitHub requires a webhook URL whenever hook_attributes is present, even if inactive.
  assert.equal(Object.hasOwn(manifest, "hook_attributes"), false);
  assert.deepEqual(manifest.default_events, []);
  const callback = new URL(manifest.redirect_url);
  assert.equal(callback.origin, new URL(url).origin);
  callback.searchParams.set("code", "example-code");
  callback.searchParams.set("state", "unrelated");
  assert.equal((await fetch(callback, { headers: { cookie } })).status, 403);
  callback.searchParams.set("state", action.searchParams.get("state"));
  assert.equal((await fetch(callback)).status, 403);
  assert.equal(exchanges, 0);
  const approved = await fetch(callback, { headers: { cookie }, redirect: "manual" });
  assert.equal(approved.status, 303);
  assert.equal(
    approved.headers.get("location"),
    "https://github.com/apps/notes-reader-editor/installations/new",
  );
  assert.equal(await approved.text(), "");
  const env = parseEnv(await readFile(envFile, "utf8"));
  assert.deepEqual(Object.keys(env).sort(), [
    "CONTENT_REPOSITORY",
    "EDITOR_SESSION_SECRET",
    "GITHUB_APP_ID",
    "GITHUB_APP_PRIVATE_KEY",
    "GITHUB_APP_SLUG",
  ]);
  assert.equal(env.CONTENT_REPOSITORY, "NotesOrg/notes");
  assert.equal(env.GITHUB_APP_ID, "7");
  assert.equal(
    createPrivateKey(env.GITHUB_APP_PRIVATE_KEY).export({ type: "pkcs1", format: "pem" }),
    pem,
  );
  assert.equal((await stat(envFile)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(dirname(envFile)), ["github.env"]);
  const again = await registerGitHubApp("NotesOrg/notes", root, fixture);
  assert.equal(again.url, approved.headers.get("location"));
  assert.equal(exchanges, 1);
});
