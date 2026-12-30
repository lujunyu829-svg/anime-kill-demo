import { execFileSync } from "node:child_process";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { APP_VERSION } from "./runtime/persistence.js";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const cli = "node_modules/@capacitor/cli/bin/capacitor";
const cap = command => execFileSync(process.execPath, [cli, command, "ios"], { stdio: "inherit" });
if (!existsSync("ios/App/App.xcodeproj")) cap("add");
cap("sync");

const project = "ios/App/App.xcodeproj/project.pbxproj";
const pbx = (await readFile(project, "utf8"))
  .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${APP_VERSION};`)
  .replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, "CURRENT_PROJECT_VERSION = 7;")
  .replace(/IPHONEOS_DEPLOYMENT_TARGET = [^;]+;/g, "IPHONEOS_DEPLOYMENT_TARGET = 17.0;");
await writeFile(project, pbx);

const plist = "ios/App/App/Info.plist";
const info = (await readFile(plist, "utf8"))
  .replace(/^\s*<string>UIInterfaceOrientationPortrait(?:UpsideDown)?<\/string>/gm, "")
  .replace(/\s*<key>UIRequiresFullScreen<\/key>\s*<true\/>/, "")
  .replace(/<\/dict>\s*<\/plist>/, "\t<key>UIRequiresFullScreen</key>\n\t<true/>\n</dict>\n</plist>");
if (info.includes("UIInterfaceOrientationPortrait") || !info.includes("UIRequiresFullScreen")
    || (info.match(/UIInterfaceOrientationLandscape/g) || []).length !== 4) throw Error("请检查 iOS 横屏设置");
await writeFile(plist, info);

const assets = "ios/App/App/Assets.xcassets";
await sharp("assets/icon-only.png").flatten({ background: "#090b17" }).png().toFile(assets + "/AppIcon.appiconset/AppIcon-512@2x.png");
const splash = assets + "/Splash.imageset/";
for (const image of JSON.parse(await readFile(splash + "Contents.json", "utf8")).images) {
  await copyFile("assets/splash.png", splash + image.filename);
}
console.log("iOS 工程已同步 · v" + APP_VERSION + " · iPhone / iPad 横屏 · iOS 17+");
