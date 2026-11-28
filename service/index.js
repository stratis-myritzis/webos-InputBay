'use strict';
var Service = require('webos-service');
var cp = require('child_process'), path = require('path');
var inventory = require('./inventory'), tester = require('./input-test');
var service = new Service('com.inputbay.app.service');
// Setup is active when the service runs as Moonlight's user, outside the
// developer-app jail, and is still registered that way: reinstalling resets the
// registration while an already running instance keeps going.
function setupActive() {
    var fs = require('fs');
    try {
        var stat = fs.statSync('/var/palm/jail/com.limelight.webos');
        if (stat.uid < 5000 || process.getuid() !== stat.uid) return false;
    } catch (e) { return false; }
    try {
        return fs.readFileSync('/var/luna-service2-dev/services.d/com.inputbay.app.service.service', 'utf8')
            .indexOf('\nExec=/var/lib/webosbrew/inputbay/launcher') >= 0;
    } catch (e) { return true; }
}
service.register('status', function (msg) {
    msg.respond({returnValue:true, setup:setupActive(), version:require('./package.json').version});
});
var known = {}, busy = false;
function profile(args, cb) {
    cp.execFile(process.execPath,[path.join(__dirname,'profiles.js'), JSON.stringify(args)],
        {timeout:9000}, function (err, out) {
            if (err) return cb(err);
            var result;
            try { result = JSON.parse(out); } catch (e) { return cb(Error('Could not read Moonlight settings.')); }
            cb(result.error ? Error(result.error) : null, result);
        });
}
function devices() {
    var live = inventory.list(), now = Date.now();
    live.forEach(function (d) {
        var past = known[d.id];
        var changed = past && (d.number !== past.number || !past.connected);
        d.lastChange = changed ? now : (past ? past.lastChange : 0);
        d.connected = true;
        d.status = inventory.status(d);
        d.reconnecting = d.lastChange > now - 45000;
        if (d.reconnecting) d.status += ' · Reconnected recently';
        known[d.id] = d;
    });
    // Unplugged devices are not listed, but are remembered briefly so a quick
    // re-enumeration still shows "Reconnected recently".
    Object.keys(known).forEach(function (id) {
        if (live.some(function (d) { return d.id === id; })) return;
        var old = known[id];
        if (old.connected) { old.lastChange = now; old.connected = false; }
        if (now - old.lastChange >= 45000) delete known[id];
    });
    return live;
}
// Push a notice to the open app whenever USB or input devices change, checking
// only while someone is subscribed.
var watchers = {}, watchTimer = null, lastTopology = '';
function topology() {
    var fs = require('fs'), parts = [];
    ['/sys/bus/usb/devices', '/sys/class/input'].forEach(function (dir) {
        try {
            fs.readdirSync(dir).forEach(function (name) {
                var number = '';
                if (/^\d+-[\d.]+$/.test(name)) {
                    try { number = fs.readFileSync(dir + '/' + name + '/devnum', 'utf8').trim(); } catch (e) {}
                }
                parts.push(name + number);
            });
        } catch (e) {}
    });
    return parts.sort().join(',');
}
function watchTick() {
    var now = topology();
    if (now === lastTopology) return;
    lastTopology = now;
    Object.keys(watchers).forEach(function (token) {
        watchers[token].respond({returnValue:true, subscribed:true, changed:true});
    });
}
service.register('watch', function (msg) {
    if (msg.sender !== 'com.inputbay.app' || !msg.isSubscription) {
        return msg.respond({returnValue:false,errorCode:-1,errorText:'Subscribe from InputBay.'});
    }
    watchers[msg.uniqueToken] = msg;
    msg.respond({returnValue:true, subscribed:true});
    if (!watchTimer) { lastTopology = topology(); watchTimer = setInterval(watchTick, 500); }
}, function (msg) {
    delete watchers[msg.uniqueToken];
    if (!Object.keys(watchers).length && watchTimer) { clearInterval(watchTimer); watchTimer = null; }
});
['list','test','inspect','learn','enable','driver','undo'].forEach(function (method) {
    service.register(method, function(msg) {
        function reply(err, data) {
            msg.respond(err ? {returnValue:false,errorCode:-1,errorText:err.message} :
                {returnValue:true,data:data});
        }
        if (msg.sender !== 'com.inputbay.app') return reply(Error('Open InputBay to use this service.'));
        var payload = msg.payload || {};
        try {
            if (method === 'list') {
                var list = devices();
                return profile({op:'state'}, function(err,state) {
                    reply(null,{devices:list, profiles:err ? {} : state.profiles, restart:!err && state.restart,
                        profileError:err ? err.message : ''});
                });
            }
            if (busy) return reply(Error('An input operation is in progress.'));
            var args = {op:method,key:payload.key,name:payload.name,ignore:!!payload.ignore}, target;
            // Saved profiles can be changed or removed while their device is unplugged.
            if (method !== 'undo' && !(method === 'driver' && !payload.id)) {
                target = inventory.find(inventory.list(),payload.id);
                args.key = target.key; args.name = target.name;
                args.hidapiIgnore = target.hidapiIgnore; args.gamepad = target.gamepad;
                args.paths = target.nodes.filter(function (n) {return n.kind === 'Gamepad';})
                    .map(function(n) {return '/dev/input/' + n.event;}).concat(target.hidraw);
                if (payload.changes && method === 'enable') {
                    args.changes = payload.changes; args.guid = payload.guid;
                }
            }
            busy = true;
            var finish = function(err,data) { busy = false; reply(err,data); };
            if (method === 'test') tester.sample(target, finish);
            else profile(args, finish);
        } catch (e) { busy = false; reply(e); }
    });
});
