'use strict';

var fs = require('fs');
var usbDir = '/sys/bus/usb/devices';
var inputDir = '/sys/class/input';
var portName = /^\d+-\d+(?:\.\d+)*$/;

function read(path) {
    try { return fs.readFileSync(path, 'utf8').trim(); }
    catch (e) { if (e.code === 'ENOENT' || e.code === 'ENODEV') return ''; throw e; }
}

// The B7's kernel prints bitmaps as 32-bit words, most significant first.
function hasBit(mask, bit) {
    var words = mask.trim().split(/\s+/);
    var word = parseInt(words[words.length - 1 - Math.floor(bit / 32)] || '0', 16);
    return Boolean(word & (1 << (bit % 32)));
}

function field(block, pattern) {
    var match = pattern.exec(block);
    return match ? match[1] : '';
}

function parseInputs(proc) {
    var result = [];
    proc.split(/\n\s*\n/).forEach(function (block) {
        var sys = field(block, /^S: Sysfs=(.+)$/m);
        var parent = /\/(\d+-\d+(?:\.\d+)*):\d+\.\d+\//.exec(sys);
        var event = field(block, /^H: Handlers=.*?\b(event\d+)\b/m);
        if (!parent || !event) return;
        var key = field(block, /^B: KEY=(.*)$/m);
        var abs = field(block, /^B: ABS=(.*)$/m);
        var rel = field(block, /^B: REL=(.*)$/m);
        var kind = 'Other HID';
        if (hasBit(abs, 0) && hasBit(abs, 1) && (hasBit(key, 304) || hasBit(key, 288))) kind = 'Gamepad';
        else if (hasBit(rel, 0) && hasBit(rel, 1) && hasBit(key, 272)) kind = 'Mouse';
        else if (hasBit(key, 30) && hasBit(key, 28)) kind = 'Keyboard';
        result.push({port: parent[1], sys: sys, event: event, kind: kind});
    });
    return result;
}

function matches(node) {
    try { return fs.realpathSync(inputDir + '/' + node.event + '/device') === '/sys' + node.sys; }
    catch (e) { return false; }
}

function children(dir) {
    try { return fs.readdirSync(dir); }
    catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return []; throw e; }
}

// SDL's HIDAPI joysticks are reported by their hidraw path rather than an event node.
function hidrawNodes(port, entries) {
    var found = [];
    entries.forEach(function (entry) {
        if (entry.indexOf(port + ':') !== 0) return;
        children(usbDir + '/' + entry).forEach(function (hid) {
            if (!/^[0-9A-F]{4}:[0-9A-F]{4}:[0-9A-F]{4}\.[0-9A-F]+$/i.test(hid)) return;
            children(usbDir + '/' + entry + '/' + hid + '/hidraw').forEach(function (node) {
                if (/^hidraw\d+$/.test(node)) found.push('/dev/' + node);
            });
        });
    });
    return found;
}

// Profiles are keyed by USB ID and interface count, because one controller can
// enumerate differently over its cable and through its wireless receiver.
// hidapiIgnore: the device misbehaves under SDL's HIDAPI driver and works
// through the Linux input driver instead.
// Both connections report the same USB descriptors except the interface count:
// the receiver exposes gamepad + mouse + keyboard (3 interfaces); the cable
// uses another count, so it is the default for this USB ID.
var known = {
    '2563:0526/3': {name: 'Trust Muta / ShanWan gamepad (wireless receiver)', gamepad: true, hidapiIgnore: true},
    '2563:0526': {name: 'Trust Muta / ShanWan gamepad (USB cable)', gamepad: true, hidapiIgnore: true}
};

function describe(vid, pid, interfaces, product) {
    var key = vid + ':' + pid + '/' + interfaces, quirk = known[key] || known[vid + ':' + pid];
    return {key: key, known: !!quirk, name: (quirk && quirk.name) || product || 'USB input device',
        gamepad: !!(quirk && quirk.gamepad), hidapiIgnore: !!(quirk && quirk.hidapiIgnore)};
}

function list() {
    var entries = fs.readdirSync(usbDir);
    var inputs = parseInputs(read('/proc/bus/input/devices'));
    var devices = [];
    entries.filter(function (port) { return portName.test(port); }).forEach(function (port) {
        var path = usbDir + '/' + port + '/';
        var vid = read(path + 'idVendor'), pid = read(path + 'idProduct');
        if (!vid || !pid) return;
        var nodes = inputs.filter(function (n) {
            return n.port === port && matches(n);
        });
        var isHid = nodes.length || entries.some(function (entry) {
            return entry.indexOf(port + ':') === 0 && read(usbDir + '/' + entry + '/bInterfaceClass') === '03';
        });
        var interfaces = parseInt(read(path + 'bNumInterfaces'), 10) || 0;
        // Unconfigured (mid-enumeration or deauthorized) devices are not usable yet.
        if (!interfaces || read(path + 'authorized') === '0') return;
        var info = describe(vid, pid, interfaces, read(path + 'product'));
        if (!isHid && !info.known) return;
        var number = read(path + 'devnum');
        if (!number) return;
        devices.push({id: info.key + '@' + port, key: info.key, port: port, vid: vid, pid: pid, number: number,
            name: info.name, nodes: nodes, hidraw: hidrawNodes(port, entries), hidapiIgnore: info.hidapiIgnore,
            gamepad: info.gamepad || nodes.some(function (n) { return n.kind === 'Gamepad'; })});
    });
    return devices;
}

function find(devices, id) {
    for (var i = 0; i < devices.length; i++) if (devices[i].id === id) return devices[i];
    throw Error('Device disconnected. Reconnect it and try again.');
}

function status(device) {
    var kinds = [];
    device.nodes.forEach(function (n) { if (kinds.indexOf(n.kind) < 0) kinds.push(n.kind); });
    if (device.gamepad && kinds.indexOf('Gamepad') < 0) {
        return kinds.indexOf('Mouse') >= 0 ? 'Mouse interface only, gamepad missing' : 'Waiting for gamepad interface';
    }
    return kinds.length ? kinds.join(' + ') + ' ready' : 'USB detected';
}

exports.list = list;
exports.find = find;
exports.matches = matches;
exports.parseInputs = parseInputs;
exports.describe = describe;
exports.status = status;
