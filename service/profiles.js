// All Moonlight file operations run under its own application UID.
// Moonlight's executable is never replaced: its luna-service2 role, which grants
// video decoder access, is bound to bin/moonlight. Profiles are applied by
// pointing appinfo.json "main" at a launcher that execs bin/moonlight.
'use strict';
var fs = require('fs'), crypto = require('crypto'), cp = require('child_process');
var path = require('path'), inventory = require('./inventory');
var appDir, bin, appinfo, main, conf, launcher, helper;
var stockMain = 'bin/moonlight', hookMain = 'bin/inputbay-launch';
function configure(dir, launchHelper) {
    appDir = dir; bin = dir + '/bin'; appinfo = dir + '/appinfo.json';
    main = bin + '/moonlight'; conf = bin + '/inputbay.conf';
    launcher = bin + '/inputbay-launch'; helper = launchHelper;
}
configure('/media/developer/apps/usr/palm/applications/com.limelight.webos', path.join(__dirname, 'moonlight-launch'));
var header = '# inputbay-v1';
var profileKey = /^[0-9a-f]{4}:[0-9a-f]{4}\/\d{1,2}$/;
var controls = ('a b x y back start guide leftstick rightstick leftshoulder rightshoulder ' +
    'dpup dpdown dpleft dpright leftx lefty rightx righty lefttrigger righttrigger').split(' ');

function isFile(file) {
    try { if (!fs.lstatSync(file).isFile()) throw Error('Unexpected file type at ' + file); return true; }
    catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}
function same(a, b) {
    return fs.statSync(a).size === fs.statSync(b).size &&
        crypto.createHash('sha256').update(fs.readFileSync(a)).digest('hex') ===
        crypto.createHash('sha256').update(fs.readFileSync(b)).digest('hex');
}
function atomic(file, data, mode) {
    var tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, data, {flag:'wx', mode:mode});
    try { fs.chmodSync(tmp, mode); fs.renameSync(tmp, file); }
    finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
}
function profile(name) { return {name:String(name || 'USB gamepad').replace(/[\r\n\]]/g, ' ').slice(0, 80), hidapi:false, mappings:[]}; }
function usbId(key) { return '0x' + key.slice(0, 4) + '/0x' + key.slice(5, 9); }
// Format: "[vvvv:pppp/interfaces] name", optional "hidapi-ignore 0xvvvv/0xpppp",
// then SDL mapping lines. bin/inputbay-launch reads the same file.
function readProfiles() {
    if (!isFile(conf)) return {};
    var lines = fs.readFileSync(conf, 'utf8').trim().split('\n');
    if (lines.shift() !== header) throw Error('An unrelated file occupies the profile path.');
    var entries = {}, key, m;
    lines.forEach(function (line) {
        if ((m = /^\[([^\]]+)\] (.*)$/.exec(line)) && profileKey.test(m[1])) {
            // Known devices always use their current name from the inventory table.
            key = m[1]; entries[key] = profile(inventory.describe(key.slice(0, 4), key.slice(5, 9), +key.slice(10), m[2]).name);
        } else if (key && line === 'hidapi-ignore ' + usbId(key)) entries[key].hidapi = true;
        else if (key && /^[a-f0-9]{32},/.test(line)) entries[key].mappings.push(line);
        else throw Error('Unexpected controller profile format.');
    });
    return entries;
}
function encode(profiles) {
    var lines = [header];
    Object.keys(profiles).sort().forEach(function (key) {
        lines.push('[' + key + '] ' + profiles[key].name);
        if (profiles[key].hidapi) lines.push('hidapi-ignore ' + usbId(key));
        lines = lines.concat(profiles[key].mappings);
    });
    return lines.join('\n') + '\n';
}
// Settings Moonlight will receive, so SDL probes see controllers the same way.
function sdlEnvironment(profiles) {
    var ignore = [], mappings = [];
    Object.keys(profiles).forEach(function (key) {
        if (profiles[key].hidapi && ignore.indexOf(usbId(key)) < 0) ignore.push(usbId(key));
        mappings = mappings.concat(profiles[key].mappings);
    });
    return {SDL_HIDAPI_IGNORE_DEVICES:ignore.join(','), SDL_GAMECONTROLLERCONFIG:mappings.join('\n')};
}
function prune(profiles, key) {
    if (profiles[key] && !profiles[key].hidapi && !profiles[key].mappings.length) delete profiles[key];
}

// Apply only bindings captured by SDL for the current device. Preserve unmapped
// controls and opaque SDL fields such as crc and platform from its original map.
function remap(guid, base, changes) {
    if (!/^[a-f0-9]{32}$/.test(guid)) throw Error('Missing SDL identity.');
    var fields = (base || (guid + ',USB gamepad,platform:webOS,')).split(',');
    var result = [guid, 'Custom gamepad'];
    fields.slice(2).forEach(function (field) {
        if (field && !Object.prototype.hasOwnProperty.call(changes, field.split(':')[0])) result.push(field);
    });
    Object.keys(changes).forEach(function (key) {
        if (controls.indexOf(key) < 0 || !/^(?:b\d{1,3}|a\d{1,3}~?|h\d{1,2}\.[1248])$/.test(changes[key])) {
            throw Error('Invalid SDL binding.');
        }
        result.push(key + ':' + changes[key]);
    });
    return result.join(',') + ',';
}
function appMain() { return JSON.parse(fs.readFileSync(appinfo, 'utf8')).main; }
function setMain(value) {
    var info = JSON.parse(fs.readFileSync(appinfo, 'utf8'));
    if (info.main === value) return;
    if (info.main !== stockMain && info.main !== hookMain) throw Error('Unexpected Moonlight launch entry.');
    info.main = value;
    atomic(appinfo, JSON.stringify(info, null, 4) + '\n', 420);
}
// The application manager reads appinfo.json at boot, so a launch entry changed
// since then is not in effect yet.
function restartNeeded() {
    var uptime = parseFloat(fs.readFileSync('/proc/uptime', 'utf8'));
    return appMain() === hookMain && fs.statSync(appinfo).mtime.getTime() > Date.now() - uptime * 1000;
}
function save(profiles) {
    if (!Object.keys(profiles).length) {
        if (isFile(conf)) fs.unlinkSync(conf);
        // Until the TV restarts the launcher may still be used; without a profile
        // file it runs Moonlight unchanged, so it stays installed.
        setMain(stockMain);
        return;
    }
    if (!isFile(launcher) || !same(launcher, helper)) atomic(launcher, fs.readFileSync(helper), 493);
    atomic(conf, encode(profiles), 420);
    setMain(hookMain);
}
function dispatch(args, cb) {
    var stat = fs.statSync('/var/palm/jail/com.limelight.webos');
    if (stat.uid < 5000 || stat.gid !== 5000) throw Error('Open Moonlight once to initialize its app account.');
    if (process.getuid() === 0) {
        process.setgroups([505]); // compositor group, same as Moonlight
        process.setgid(stat.gid);
        process.setuid(stat.uid);
    }
    if (!isFile(main)) throw Error('Moonlight is not installed.');
    var profiles = readProfiles();
    // Re-apply profiles if Moonlight was reinstalled or the launcher is outdated.
    if (Object.keys(profiles).length && (appMain() !== hookMain || !isFile(launcher) || !same(launcher, helper))) {
        save(profiles);
    }
    if (args.op === 'state') return cb(null, {profiles:profiles, restart:restartNeeded()});
    if (!profileKey.test(args.key)) throw Error('Unknown profile.');
    if (args.op === 'undo') {
        if (profiles[args.key]) { delete profiles[args.key]; save(profiles); }
        return cb(null, {});
    }
    if (args.op === 'driver') {
        if (!profiles[args.key] && !args.name) throw Error('Unknown profile.');
        profiles[args.key] = profiles[args.key] || profile(args.name);
        // SDL can only skip HIDAPI per USB ID, so every profile of that ID follows.
        Object.keys(profiles).forEach(function (k) {
            if (k.slice(0, 9) !== args.key.slice(0, 9)) return;
            profiles[k].hidapi = !!args.ignore;
            prune(profiles, k);
        });
        save(profiles);
        return cb(null, {restart:restartNeeded()});
    }
    if (args.op === 'enable' && !args.changes) {
        if (!args.hidapiIgnore) return cb(null, {native:true, gamepad:!!args.gamepad});
        profiles[args.key] = profiles[args.key] || profile(args.name);
        profiles[args.key].hidapi = true;
        save(profiles);
        return cb(null, {restart:restartNeeded()});
    }
    if (!args.paths.length) throw Error('Waiting for a gamepad input interface.');
    // A device without a profile is probed with its recommended driver setting.
    var entry = profiles[args.key] || profile(args.name);
    if (!profiles[args.key]) entry.hidapi = !!args.hidapiIgnore;
    var probeProfiles = {};
    Object.keys(profiles).forEach(function (k) { probeProfiles[k] = profiles[k]; });
    probeProfiles[args.key] = entry;
    var childEnv = {}, sdlEnv = sdlEnvironment(probeProfiles);
    Object.keys(process.env).forEach(function (k) { childEnv[k] = process.env[k]; });
    Object.keys(sdlEnv).forEach(function (k) { childEnv[k] = sdlEnv[k]; });
    cp.execFile('/usr/bin/python', ['-E','-s','-S',path.join(__dirname,'sdl-probe.py'),
        args.op === 'learn' ? 'learn' : 'info'].concat(args.paths),
        {env:childEnv,timeout:6500}, function (err, stdout, stderr) {
            if (err) return cb(Error((stderr.trim().split('\n').pop() || err.message).slice(0,220)));
            // webOS SDL may print diagnostics to stdout before the GUID.
            var lines = stdout.split('\n'), i;
            for (i = 0; i < lines.length && !/^[0-9a-f]{32}$/.test(lines[i]); i++) {}
            if (i === lines.length) return cb(Error('No SDL gamepad found.'));
            var guid = lines[i], mapping = lines[i+1] || '';
            try {
                if (args.op === 'enable') {
                    if (args.guid !== guid) throw Error('Gamepad changed during setup.');
                    Object.keys(profiles).forEach(function (k) {
                        if (k !== args.key && profiles[k].mappings.some(function (m) { return m.slice(0,32) === guid; })) {
                            throw Error('"' + profiles[k].name + '" already maps this controller. Remove that profile first.');
                        }
                    });
                    var corrected = remap(guid, mapping, args.changes);
                    entry.mappings = entry.mappings.filter(function (m) {return m.slice(0,32) !== guid;});
                    entry.mappings.push(corrected);
                    profiles[args.key] = entry;
                    save(profiles);
                }
                cb(null,{guid:guid, mapping:mapping, binding:lines[i+2] || '', restart:restartNeeded()});
            } catch (e) { cb(e); }
        });
}
exports.remap = remap;
exports.configure = configure; exports.save = save;
exports.readProfiles = readProfiles;
function answer(err, data) { console.log(JSON.stringify(err ? {error:err.message} : data)); }
if (require.main === module) {
    try { dispatch(JSON.parse(process.argv[2]), answer); } catch(e) { answer(e); }
}
