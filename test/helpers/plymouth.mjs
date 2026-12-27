// Plays the boot splash without Plymouth. Its script language is close to
// JavaScript, so the script is turned into that, character for character (which
// keeps coverage on the right lines), and run with a make-believe screen and
// the real pictures' sizes.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SPLASH = join(REPO, 'assets', 'splash');
export const source = readFileSync(join(SPLASH, 'splash.script'), 'utf8');

const javascript = source
  .replace(/#.*/g, (comment) => ' '.repeat(comment.length))
  .replace(/\bfun (\w+)\(([^)]*)\) \{/g, (whole, name, args) => `${name}=(${args})=>{`.padEnd(whole.length));

class Picture {
  constructor(name, width, height) { Object.assign(this, { name, width: Math.floor(width), height: Math.floor(height) }); }
  GetWidth() { return this.width; }
  GetHeight() { return this.height; }
  Scale(width, height) { return new Picture(this.name, width, height); }
}
function Image(name) {
  const png = readFileSync(name === 'watermark.png' ? join(REPO, 'assets', 'logo.png') : join(SPLASH, name)); // linuxlive adds the logo as watermark.png
  return new Picture(name, png.readUInt32BE(16), png.readUInt32BE(20));
}
Image.Text = (text) => new Picture(`text:${text}`, text.length * 8, 16);

/** Starts the splash on a screen of this size. */
export function play(width, height) {
  const screen = { width, height };
  const sprites = [];
  const on = {};
  class Drawn {
    constructor(image) { this.image = image; this.x = this.y = this.z = 0; sprites.push(this); }
    SetImage(image) { this.image = image; }
    GetImage() { return this.image; }
    SetX(x) { this.x = x; }
    SetY(y) { this.y = y; }
    SetZ(z) { this.z = z; }
    SetPosition(x, y, z) { Object.assign(this, { x, y, z }); }
  }
  const context = vm.createContext({
    Image, Sprite: (image) => new Drawn(image),
    Math: { Int: Math.trunc, Max: Math.max, Min: Math.min },
    Window: { GetWidth: () => screen.width, GetHeight: () => screen.height, SetBackgroundTopColor() {}, SetBackgroundBottomColor() {} },
    Plymouth: new Proxy({}, { get: (_, name) => (callback) => { on[name.replace(/^Set|Function$/g, '')] = callback; } }),
  });
  context.global = context;
  // Plymouth makes a list the first time something is put in it.
  for (const [, name] of javascript.matchAll(/^\s*(?:for .*\) )?(\w+)\[\w+\] = /gm)) context[name] ??= {};
  new vm.Script(javascript, { filename: pathToFileURL(join(SPLASH, 'splash.script')).href }).runInContext(context);
  const named = (name) => sprites.filter((s) => s.image?.name === name);
  return {
    screen, on, sprites, named,
    one: (name) => { const found = named(name); if (found.length !== 1) throw new Error(`${found.length} of ${name}`); return found[0]; },
    /** Plymouth refreshes the splash about 50 times a second. */
    seconds: (n) => { for (let i = 0; i < Math.round(n * 50); i++) on.Refresh(); },
    text: () => sprites.map((s) => s.image?.name ?? '').filter((n) => n.startsWith('text:')).map((n) => n.slice(5)).join('|'),
  };
}
