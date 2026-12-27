// scripts/build.sh and the commands in files/, with stand-ins for the tools, the network and sudo.
//   node --test test/*.test.mjs
import assert from 'node:assert/strict';
import { utimesSync } from 'node:fs';
import { test } from 'node:test';
import { repoText, sandbox } from './helpers/shell.mjs';

const TOOLS = [...repoText('scripts/build.sh').matchAll(/^\t"([\w-]+) -/gm)].map((m) => m[1]);

// ---- the build

function image(t) {
  const box = sandbox(t);
  box.command('/usr/libexec/opensourceintel/osint-uv');
  box.write('/usr/local/bin/other');
  box.write('/var/cache/opensourceintel-uv/x');
  box.stub('sleep');
  // A download makes the file; SpiderFoot's page answers from the third time on.
  box.stub('curl', `while [ $# -gt 0 ]; do
  case $1 in -o) out=$2 ;; -w) web=1 ;; esac; shift; done
if [ "\${web:-}" ]; then
  n=$(grep -c http_code "${box.root}/calls"); [ "$n" -ge "\${ANSWERS_AFTER:-3}" ] && printf 200 || { printf 500; exit 22; }
else : >"$out"; fi`);
  box.stub('sha256sum', `cat >>"${box.root}/sums"; exit "\${BAD_SUM:-0}"`);
  box.stub('unzip', 'mkdir -p "$4"; for f in subfinder findomain; do echo "$f" >"$4/$f"; done');
  box.stub('tar', 'mkdir -p "$4/amass_linux_amd64"; echo amass >"$4/amass_linux_amd64/amass"');
  for (const tool of TOOLS) box.stub(tool);
  box.stub('spiderfoot', '[ "$1" = -l ] || exit 0; echo "started in $(pwd)"; exec tail -f /dev/null');
  return box;
}

test('the build installs the tools at their pinned versions and checks that each one starts', (t) => {
  const box = image(t);
  const { code, out, err } = box.run('scripts/build.sh');
  assert.equal(code, 0, err);
  assert.deepEqual(box.calls('osint-uv').map((c) => c.split(' ').pop()), ['maigret==0.6.7', 'holehe==1.61', 'uro==1.0.2']);
  for (const name of ['subfinder', 'findomain', 'amass']) assert.equal(box.read(`/usr/local/bin/${name}`), `${name}\n`);
  // Each download is checked against its own sum, by name.
  const sums = box.read('/sums').trim().split('\n').map((l) => /^([0-9a-f]{64}) {2}.*\/([\w.-]+)$/.exec(l).slice(1));
  assert.deepEqual(sums.map((s) => s[1]), ['subfinder_2.17.0_linux_amd64.zip', 'findomain-linux.zip', 'amass_linux_amd64.tar.gz']);
  assert.equal(new Set(sums.map((s) => s[0])).size, 3);
  assert.equal(TOOLS.length, 17);
  for (const tool of TOOLS) assert.match(out, new RegExp(`^ok: ${tool} `, 'm'));
  assert.match(out, /SpiderFoot's web interface \(200 from \/\)/);
  assert.ok(!box.has('/var/cache/opensourceintel-uv') && !box.has('/tmp/osint-check'), 'nothing left behind');
});

test('a download that is not what was pinned is not installed', (t) => {
  const box = image(t);
  assert.equal(box.run('scripts/build.sh', [], { env: { BAD_SUM: '1' } }).code, 1);
  assert.deepEqual(['subfinder', 'findomain', 'amass'].filter((n) => box.has(`/usr/local/bin/${n}`)), []);
});

test('a tool that does not start stops the build; one that only dislikes its help does not', (t) => {
  for (const [body, stops] of [
    ['exit 127', true], ['exit 126', true], ['exit 124', true],
    ['echo "Traceback (most recent call last):"', true],
    ['echo "x: error while loading shared libraries: libx.so" >&2; exit 1', true],
    ['echo usage; exit 2', false],
  ]) {
    const box = image(t);
    box.stub('holehe', body);
    const { code, err } = box.run('scripts/build.sh');
    assert.equal(code, stops ? 1 : 0, body);
    assert.equal(/'holehe --help' did not start/.test(err), stops, body);
  }
});

test("SpiderFoot's web interface has to serve its page", (t) => {
  const box = image(t);
  const { code, out, err } = box.run('scripts/build.sh', [], { env: { ANSWERS_AFTER: '1000' } });
  assert.equal(code, 1);
  assert.match(err, /answered 500, not 200/);
  assert.match(out, /started in \/$/m, 'its log is shown; it was started from elsewhere, as people do');
  assert.equal(box.calls('sleep').length, 60);
});

test('osint-uv installs uv once, checked, and keeps everything in its own folder', (t) => {
  const box = sandbox(t);
  box.stub('curl', 'while [ $# -gt 0 ]; do [ "$1" = -o ] && : >"$2"; shift; done');
  box.stub('sha256sum', `cat >"${box.root}/sum"; exit "\${BAD_SUM:-0}"`);
  box.stub('tar', `printf '#!/bin/sh\\necho "uv $* in $UV_TOOL_DIR, commands in $UV_TOOL_BIN_DIR"\\n' >"$4/uv"`);
  const bad = box.run('files/osint-uv', ['venv'], { env: { BAD_SUM: '1' } });
  assert.equal(bad.code, 1);
  assert.equal(box.has('/opt/opensourceintel/bin/uv'), false);
  const first = box.run('files/osint-uv', ['tool', 'install', 'x']);
  assert.equal(first.code, 0, first.err);
  assert.equal(box.plain(first.out), 'uv tool install x in /opt/opensourceintel/tools, commands in /usr/local/bin\n');
  const version = /UV_VERSION=(\S+)/.exec(repoText('files/osint-uv'))[1];
  assert.ok(box.calls('curl')[1].includes(`/download/${version}/uv-x86_64-unknown-linux-gnu.tar.gz`));
  assert.match(box.read('/sum'), /^[0-9a-f]{64} {2}/);
  assert.equal(box.run('files/osint-uv', ['venv']).code, 0);
  assert.equal(box.calls('curl').length, 2, 'the second time it is there');
});

// ---- the commands

test('osint names every tool the build checks', (t) => {
  const { code, out } = sandbox(t).run('files/osint');
  assert.equal(code, 0);
  assert.equal(TOOLS.filter((tool) => !out.includes(tool === 'spiderfoot-cli' ? 'spiderfoot' : tool)).join(), '');
});

test('SpiderFoot runs from its own folder, the others where you are', (t) => {
  const box = sandbox(t);
  for (const tool of ['spiderfoot', 'metagoofil']) box.command(`/opt/opensourceintel/${tool}/.venv/bin/python`, 'pwd');
  const where = (file, ...args) => box.run(file, args).out.trim().split('/').pop();
  assert.equal(where('files/spiderfoot', '-s', 'example.com'), 'spiderfoot');
  assert.notEqual(where('files/spiderfoot-cli', '-q'), 'spiderfoot');
  assert.notEqual(where('files/metagoofil', '-d', 'example.com'), 'metagoofil');
  assert.deepEqual(box.calls().map(box.plain), [
    'python /opt/opensourceintel/spiderfoot/sf.py -s example.com',
    'python /opt/opensourceintel/spiderfoot/sfcli.py -q',
    'python /opt/opensourceintel/metagoofil/metagoofil.py -d example.com',
  ]);
  assert.equal(sandbox(t).run('files/spiderfoot').code, 1, 'no folder, no start');
});

test('spiderfoot-web starts it if need be, waits, and opens it', (t) => {
  const box = sandbox(t);
  box.stub('xdg-open');
  box.stub('sleep');
  box.stub('nohup', 'echo log');
  box.stub('curl', `[ "$(grep -c '^curl' "${box.root}/calls")" -ge "$UP_AT" ]`);
  assert.equal(box.run('files/spiderfoot-web', [], { env: { UP_AT: '4' } }).code, 0);
  assert.deepEqual(box.calls('nohup').map(box.plain), ['nohup /usr/local/bin/spiderfoot -l 127.0.0.1:5001']);
  assert.equal(box.calls('sleep').length, 2);
  assert.equal(box.run('files/spiderfoot-web', [], { env: { UP_AT: '1' } }).code, 0);
  assert.equal(box.calls('nohup').length, 1, 'already running');
  assert.deepEqual(box.calls('xdg-open'), Array(2).fill('xdg-open http://127.0.0.1:5001/'));
});

test('spiderfoot-web says so when SpiderFoot does not start', (t) => {
  const box = sandbox(t);
  for (const name of ['sleep', 'nohup', 'zenity']) box.stub(name);
  box.stub('curl', 'exit 7');
  assert.equal(box.run('files/spiderfoot-web').code, 1);
  assert.equal(box.calls('sleep').length, 60);
  assert.match(box.calls('zenity')[0], /did not start/);
});

// ---- Get Maltego

function desk(t) {
  const box = sandbox(t);
  box.stub('xdg-user-dir', `echo "${box.root}/home/Downloads"`);
  box.stub('zenity', 'case " $* " in *" --progress "*) cat >/dev/null ;; esac');
  box.stub('xdg-open');
  box.stub('sleep');
  box.stub('sudo', '[ "$*" = "-n true" ] && exit "${SUDO:-0}"; shift; exec "$@"');
  box.stub('pkexec', 'exec "$@"');
  box.stub('apt-get', `[ "$1" = update ] && exit 0; [ -z "\${BROKEN:-}" ] || { echo "E: <libfoo> & more"; exit 100; }
printf '#!/bin/sh\\necho "maltego started $*"\\n' >"${box.root}/bin/maltego"; chmod +x "${box.root}/bin/maltego"`);
  return box;
}
const download = (box, name, time) => {
  box.write(`/home/Downloads/${name}`);
  utimesSync(box.at(`/home/Downloads/${name}`), time, time);
};

test('Get Maltego starts Maltego when it is installed', (t) => {
  const box = desk(t);
  box.stub('maltego');
  box.run('files/get-maltego', ['case.mtgl']);
  assert.deepEqual(box.calls(), ['maltego case.mtgl']);
});

test('Get Maltego opens the downloads page when there is no package', (t) => {
  const box = desk(t);
  assert.equal(box.run('files/get-maltego').code, 0);
  assert.deepEqual(box.calls('xdg-open'), ['xdg-open https://www.maltego.com/downloads/']);
  assert.deepEqual(box.calls('apt-get'), []);
});

test('Get Maltego installs nothing without a yes', (t) => {
  const box = desk(t);
  box.stub('zenity', 'exit 1');
  download(box, 'Maltego.v4.deb', 1000);
  assert.equal(box.run('files/get-maltego').code, 0);
  assert.deepEqual([box.calls('apt-get'), box.calls('sudo'), box.calls('pkexec')], [[], [], []]);
});

test('Get Maltego installs the newest package, asking for a password where one is needed', (t) => {
  for (const [SUDO, through] of [['0', 'sudo'], ['1', 'pkexec']]) {
    const box = desk(t);
    download(box, 'maltego_old.deb', 1000);
    download(box, 'Maltego.new.deb', 2000);
    const { code, out, err } = box.run('files/get-maltego', [], { env: { SUDO } });
    assert.equal(code, 0, err);
    assert.match(out, /maltego started/);
    assert.deepEqual(box.calls('apt-get').map(box.plain), ['apt-get update', 'apt-get install -y /home/Downloads/Maltego.new.deb']);
    assert.equal(box.calls(through).length, through === 'sudo' ? 2 : 1);
  }
});

test('Get Maltego shows why it did not install', (t) => {
  const box = desk(t);
  download(box, 'Maltego.deb', 1000);
  const { code } = box.run('files/get-maltego', [], { env: { BROKEN: '1' } });
  assert.equal(code, 1);
  assert.match(box.read('/calls'), /did not install[^]*E: &lt;libfoo> &amp; more/, 'safe in the dialog, which reads markup');
});
