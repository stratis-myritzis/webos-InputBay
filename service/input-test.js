'use strict';

var fs = require('fs');
var inventory = require('./inventory');

// Nonexclusive reads. Revalidate the physical input before and after opening:
// this B7 pre-creates character nodes and reassigns event numbers on reconnect.
function sample(device, done) {
    var handles = [], activity = [], count = 0;
    var packet = new Buffer(16 * 64); // struct input_event on 32-bit ARM
    function close() {
        handles.forEach(function (h) { fs.closeSync(h.fd); });
        handles = [];
    }
    try {
        device.nodes.forEach(function (node) {
            if (!inventory.matches(node) || node.kind === 'Other HID') return;
            var fd = fs.openSync('/dev/input/' + node.event, 2048); // O_RDONLY | O_NONBLOCK
            if (inventory.matches(node)) handles.push({fd: fd, node: node});
            else fs.closeSync(fd);
        });
        if (!handles.length) throw Error('No active input interface to test.');
    } catch (e) { close(); return done(e); }

    var end = Date.now() + 1250;
    function tick() {
        try {
            handles.forEach(function (h) {
                for (var batch = 0; batch < 4; batch++) {
                    var bytes;
                    try { bytes = fs.readSync(h.fd, packet, 0, packet.length, null); }
                    catch (e) { if (e.code === 'EAGAIN') break; throw e; }
                    if (!bytes) break;
                    for (var p = 0; p + 16 <= bytes; p += 16) {
                        var type = packet.readUInt16LE(p + 8);
                        if (type < 1 || type > 3) continue;
                        count++;
                        // Keyboard tests report activity without recording typed keys.
                        var item = h.node.kind === 'Keyboard' ? 'Keyboard activity' :
                            h.node.kind + ' ' + ['','button','movement','axis'][type] + ' ' +
                            packet.readUInt16LE(p + 10) + ' = ' + packet.readInt32LE(p + 12);
                        if (activity.length === 6) activity.shift();
                        activity.push(item);
                    }
                }
            });
            if (Date.now() < end) return setTimeout(tick, 35);
            close();
            done(null, {count: count, activity: activity});
        } catch (e) { close(); done(e); }
    }
    tick();
}
exports.sample = sample;
