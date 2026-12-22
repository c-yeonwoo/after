import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, copyFile, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const cliRequire = createRequire(require.resolve("@capacitor/cli/package.json"));
const xcode = cliRequire("xcode");
const { addSwiftFileToAppTarget } = cliRequire("./dist/util/xcode.js");

// The scoped xcode 4 override removes uuid without downgrading Capacitor.
// Exercise the CLI's actual integration, not just its --version command.
test("Capacitor can edit an iOS project with the patched Xcode parser", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "after-xcode-compat-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const original = new URL("../ios/App/App.xcodeproj/project.pbxproj", import.meta.url);
  const source = await readFile(original, "utf8");
  const file = join(directory, "project.pbxproj");
  await copyFile(original, file);
  const before = xcode.project(file);
  before.parseSync();
  const target = before.getFirstTarget().uuid;
  const configs = before.pbxXCBuildConfigurationSection();
  const packages = before.hash.project.objects.XCLocalSwiftPackageReference;
  const products = before.hash.project.objects.XCSwiftPackageProductDependency;
  assert.ok(packages && products, "fixture has real Swift package references");
  const ids = new Set(Array.from({ length: 1000 }, () => before.generateUuid()));
  assert.equal(ids.size, 1000);
  assert.ok([...ids].every((id) => /^[A-F0-9]{24}$/.test(id)));

  assert.deepEqual(addSwiftFileToAppTarget(file, "App", "AfterToolingProbe.swift"), {
    added: true,
  });
  const firstWrite = await readFile(file, "utf8");
  assert.deepEqual(addSwiftFileToAppTarget(file, "App", "AfterToolingProbe.swift"), {
    added: false,
  });
  assert.equal(await readFile(file, "utf8"), firstWrite, "registration stays idempotent");
  const after = xcode.project(file);
  after.parseSync();
  assert.ok(after.hasFile("AfterToolingProbe.swift"));
  assert.equal(after.getFirstTarget().uuid, target);
  assert.deepEqual(after.pbxXCBuildConfigurationSection(), configs);
  assert.deepEqual(after.hash.project.objects.XCLocalSwiftPackageReference, packages);
  assert.deepEqual(after.hash.project.objects.XCSwiftPackageProductDependency, products);
  assert.ok(
    Object.values(after.pbxSourcesBuildPhaseObj(target).files).some((entry) =>
      entry.comment?.includes("AfterToolingProbe.swift"),
    ),
    "the source is linked to the app target, not just registered as a file",
  );
  assert.equal(await readFile(original, "utf8"), source, "the real iOS project is untouched");
});

// The CLI and simple-plist use different CommonJS imports. Exercise both
// against a disposable copy so a dependency change cannot edit the app.
test("Capacitor and Xcode preserve the app plist across a CLI edit", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "after-plist-compat-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const simple = createRequire(cliRequire.resolve("xcode"))("simple-plist");
  const { addInfoPlistDebugIfNeeded } = cliRequire("./dist/util/spm.js");
  const source = await readFile(new URL("../ios/App/App/Info.plist", import.meta.url), "utf8");
  const original = simple.parse(source);
  const input = { ...original };
  delete input.CAPACITOR_DEBUG;
  const file = join(directory, "Info.plist");
  await writeFile(file, simple.stringify(input));
  await addInfoPlistDebugIfNeeded({ ios: { nativeTargetDirAbs: directory } });
  assert.deepEqual(simple.parse(await readFile(file, "utf8")), {
    ...original,
    CAPACITOR_DEBUG: "$(CAPACITOR_DEBUG)",
  });
});

test("native-run reads a nested USB record as bytes without connecting a device", async () => {
  const native = createRequire(cliRequire.resolve("native-run/package.json"));
  const { UsbmuxProtocolReader } = native("./dist/ios/lib/protocol/usbmux.js");
  const { UsbmuxdClient } = native("./dist/ios/lib/client/usbmuxd.js");
  const plist = native("plist");
  const expected = { Label: "애프터 & iOS", Version: 2, Enabled: true };
  const payload = plist.build({ PairRecordData: Buffer.from(plist.build(expected)) });
  const response = new UsbmuxProtocolReader(() => {}).parseBody(Buffer.from(payload));
  const client = { protocolClient: { sendMessage: async () => response } };
  assert.deepEqual(await UsbmuxdClient.prototype.readPairRecord.call(client, "fixture"), expected);
});
