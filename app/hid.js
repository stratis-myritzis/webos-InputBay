(function () {
    'use strict';
    var by = function (id) { return document.getElementById(id); };
    var list = [], profiles = {}, selected = '', busy = false, scanning = false, rescan = false, testing = false;
    var draft = null, epoch = 0, testCount = 0, layoutKey = '', stateError = '', restart = false, ready = false;
    var SERVICE = 'luna://com.inputbay.app.service', setupKey = 'inputbay.setup';
    // Generated at packaging time; holds the checksum the root setup verifies.
    var build = window.INPUTBAY_BUILD || {};
    var restartText = 'Restart the TV once to activate controller profiles in Moonlight.';
    var controlLabels = {a:'A / Cross',b:'B / Circle',x:'X / Square',y:'Y / Triangle',
        dpup:'D-pad up',dpdown:'D-pad down',dpleft:'D-pad left',dpright:'D-pad right',
        leftx:'Left stick X',lefty:'Left stick Y',rightx:'Right stick X',righty:'Right stick Y',
        lefttrigger:'Left trigger',righttrigger:'Right trigger',leftshoulder:'Left shoulder',
        rightshoulder:'Right shoulder',leftstick:'Left stick click',rightstick:'Right stick click',
        start:'Start / Options',back:'Back / Share',guide:'Guide'};
    Object.keys(controlLabels).forEach(function (key) {
        var opt = document.createElement('option'); opt.value = key; opt.textContent = controlLabels[key];
        by('control').appendChild(opt);
    });
    function message(text) { by('feedback').textContent = text; }
    function call(method, payload, success, failure) {
        webOS.service.request(SERVICE, {method:method,parameters:payload,
            onSuccess:function (res) { success(res.data); },
            onFailure:function (res) { failure(res.errorText || 'HID service unavailable.'); }});
    }
    function current() {
        for (var i=0; i<list.length; i++) if (list[i].id === selected) return list[i];
        return null;
    }
    function stop() { epoch++; testing = false; draft = null; by('activity').textContent = ''; }
    function profileSummary(p) {
        var parts = [];
        if (p.hidapi) parts.push('Linux input driver');
        if (p.mappings.length) parts.push('custom controls');
        return ' · Profile: ' + parts.join(', ') + (restart ? ' (TV restart needed)' : '');
    }
    function linuxDriver(d) {
        return !!d && Object.keys(profiles).some(function(k) {
            return k.slice(0,9) === d.key.slice(0,9) && profiles[k].hidapi;
        });
    }
    function draw() {
        var d = current(), live = d && d.connected, gamepad = live && d.nodes.some(function(n) {return n.kind === 'Gamepad';});
        var signature = JSON.stringify(list.map(function(n) {return [n.id,n.name,n.connected];}));
        if (signature !== layoutKey) {
            layoutKey = signature;
            var box = by('devices'), oldFocus = document.activeElement.getAttribute('data-id');
            box.textContent = '';
            list.forEach(function (device) {
                var b = document.createElement('button');
                b.setAttribute('data-id',device.id); b.textContent = device.name;
                b.onclick = function () { if (selected !== device.id) {stop(); selected=device.id; message(''); draw();} };
                box.appendChild(b); if (device.id === oldFocus) b.focus();
            });
        }
        Array.prototype.forEach.call(by('devices').children,function(b) {
            b.className = b.getAttribute('data-id') === selected ? 'selected' : '';
        });
        by('name').textContent = d ? d.name : 'No USB input devices';
        by('status').textContent = (d ? d.status : 'Plug in a USB receiver, keyboard, mouse or controller.') +
            (d && profiles[d.key] ? profileSummary(profiles[d.key]) : '');
        by('identity').textContent = d && d.vid ? 'USB ' + d.vid + ':' + d.pid + '   /   Port ' + d.port :
            (d ? 'Profile ' + d.key : '');
        by('interfaces').textContent = live ? d.nodes.map(function(n) {return n.kind+' ('+n.event+')';}).join('   ·   ') : '';
        by('test').textContent = testing ? 'Stop input test' : 'Test input';
        by('test').disabled = busy || !live || !d.nodes.length;
        by('enable').disabled = busy || !live || !!draft;
        by('remap').disabled = busy || !gamepad || !!draft;
        by('driver').textContent = linuxDriver(d) ? 'Driver: Linux input' : 'Driver: SDL HIDAPI';
        by('driver').disabled = busy || !live || !d.gamepad || !!draft;
        by('undo').disabled = busy || !d || !profiles[d.key];
        by('mapping').hidden = !draft;
        ['learn','save','invert','control'].forEach(function(k){by(k).disabled=busy;});
    }
    function refresh() {
        if (!ready || document.hidden) return;
        if (scanning) { rescan = true; return; }
        scanning = true; rescan = false;
        call('list',{},function(res) {
            scanning=false; list=res.devices; profiles=res.profiles; stateError=res.profileError; restart=!!res.restart;
            if (!current()) { stop(); selected=list.length ? list[0].id : ''; }
            draw();
            if (stateError && !busy && !testing && !draft) message(stateError);
            if (rescan) refresh();
        },function(err){scanning=false; message(err); if (rescan) refresh();});
    }
    function watch() {
        webOS.service.request(SERVICE, {method:'watch',parameters:{},subscribe:true,
            onSuccess:function (res) { if (res.changed) refresh(); },
            onFailure:function () { setTimeout(watch, 5000); }});
    }
    function action(method, payload, ok) {
        var id = selected; busy=true; draw();
        call(method,payload,function(data){busy=false; if (selected === id) ok(data); draw(); refresh();},
            function(err){busy=false;message(err);draw();});
    }
    function sample(token) {
        if (!testing || token !== epoch) return;
        call('test',{id:selected},function(res) {
            if (token !== epoch) return;
            testCount += res.count;
            message(testCount + ' input events received');
            if (res.activity.length) by('activity').textContent=res.activity.join('\n');
            setTimeout(function(){sample(token);},20);
        },function(err){if(token===epoch){testing=false;message(err);draw();}});
    }
    by('test').onclick=function() {
        if(testing){stop();draw();return;}
        stop(); testing=true;testCount=0;message('Press buttons or move the selected device.');draw();sample(epoch);
    };
    function applied(data, what) {
        message(what + (data.restart ? ' ' + restartText : ' Close and reopen Moonlight to apply it.'));
    }
    by('enable').onclick=function() {
        stop();action('enable',{id:selected},function(data){
            if (!data.native) return applied(data, 'Recommended settings saved.');
            message(data.gamepad ? 'Moonlight supports this controller as is. Use Map controls if a button is wrong.' :
                'Keyboards and mice work in Moonlight without a profile.');
        });
    };
    by('driver').onclick=function() {
        var d=current(), linux=linuxDriver(d);
        stop();action('driver',{id:selected,ignore:!linux},function(data){
            applied(data, linux ? 'Moonlight will use SDL HIDAPI for this USB ID.' :
                'Moonlight will use the Linux input driver for this USB ID.');
        });
    };
    by('undo').onclick=function(){
        stop();action('undo',{key:current().key},function(){message('Profile removed. Reopen Moonlight to use its defaults.');});
    };
    by('remap').onclick=function(){
        stop();action('inspect',{id:selected},function(data){
            draft={guid:data.guid,changes:{}};
            message('Choose a control, select Capture input, then press or move it.');
            by('activity').textContent=data.mapping||'No existing mapping';
        });
    };
    by('learn').onclick=function(){
        var key=by('control').value;message('Move or press '+controlLabels[key]+' now.');
        action('learn',{id:selected},function(data){
            if (!draft || draft.guid !== data.guid) {stop();message('Controller changed. Start mapping again.');return;}
            draft.changes[key]=data.binding;message(controlLabels[key]+' → '+data.binding);
        });
    };
    by('invert').onclick=function(){
        var k=by('control').value,b=draft.changes[k]||'';
        if(!/^a\d+~?$/.test(b))return message('Capture an axis for this control first.');
        draft.changes[k]=b.slice(-1)==='~'?b.slice(0,-1):b+'~';message(controlLabels[k]+' → '+draft.changes[k]);
    };
    by('save').onclick=function(){
        if(!Object.keys(draft.changes).length)return message('Capture at least one control first.');
        action('enable',{id:selected,guid:draft.guid,changes:draft.changes},function(data){stop();applied(data,'Mapping saved.');});
    };
    by('cancel').onclick=function(){stop();draw();message('Mapping canceled.');};
    by('launch').onclick=function(){
        stop();draw();webOS.service.request('luna://com.webos.applicationManager',{
            method:'launch',parameters:{id:'com.limelight.webos'},onFailure:function(r){message(r.errorText);}
        });
    };
    by('refresh').onclick=refresh;
    document.addEventListener('visibilitychange',function(){if(document.hidden){stop();draw();}else refresh();});
    document.addEventListener('keydown',function(e){
        if (e.keyCode<37||e.keyCode>40||e.target.tagName==='SELECT'&&(e.keyCode===38||e.keyCode===40)) return;
        var buttons=Array.prototype.filter.call(document.querySelectorAll('button,select'),function(b){return !b.disabled&&b.offsetWidth;});
        if (!buttons.length) return;
        var i=buttons.indexOf(document.activeElement),step=e.keyCode===37||e.keyCode===38?-1:1;
        buttons[(i+step+buttons.length)%buttons.length].focus();e.preventDefault();
    });
    // Device changes arrive through watch(); the timer only updates status text such as "Reconnected recently".
    function start() {
        if (ready) return;
        ready = true; by('setup').hidden = true; by('layout').hidden = false;
        draw(); by('refresh').focus(); refresh(); watch(); setInterval(refresh, 10000);
    }
    function showSetup(text) {
        by('setup').hidden = false; by('layout').hidden = true;
        by('setupmsg').textContent = text; by('runsetup').disabled = false; by('runsetup').focus();
    }
    function checkSetup(attempts, done) {
        function retry() { if (attempts > 1) setTimeout(function () { checkSetup(attempts - 1, done); }, 1000); else done(false); }
        webOS.service.request(SERVICE, {method:'status', parameters:{},
            onSuccess:function (res) { if (res.setup) done(true); else retry(); }, onFailure:retry});
    }
    // Homebrew Channel runs the bundled setup script as root; see service/setup.sh.
    function runSetup() {
        if (!/^[0-9a-f]{64}$/.test(build.launcherSha256 || '')) {
            return showSetup('This build is missing its setup data. Rebuild it with "npm run package".');
        }
        by('runsetup').disabled = true; by('setupmsg').textContent = 'Setting up…';
        webOS.service.request('luna://org.webosbrew.hbchannel.service', {method:'exec',
            parameters:{command:'/bin/sh /media/developer/apps/usr/palm/services/com.inputbay.app.service/setup.sh ' +
                build.launcherSha256},
            onSuccess:function () {
                by('setupmsg').textContent = 'Starting the InputBay service…';
                checkSetup(15, function (ok) {
                    if (!ok) return showSetup('Setup finished, but the service did not start. Restart the TV and open InputBay again.');
                    try { localStorage.setItem(setupKey, build.version || '1'); } catch (e) {}
                    start();
                });
            },
            onFailure:function (res) {
                var detail = (res.stderrString || '').replace(/\s+$/, '') || res.errorText || 'Unknown error.';
                if (!res.stderrString && /service|not (found|exist)/i.test(res.errorText || '')) {
                    detail = 'Homebrew Channel was not found. Install it from webosbrew.org and make sure it has root access.';
                }
                showSetup('Setup failed: ' + detail);
            }});
    }
    by('runsetup').onclick = runSetup;
    draw();
    checkSetup(2, function (ok) {
        if (ok) return start();
        var previous = null;
        try { previous = localStorage.getItem(setupKey); } catch (e) {}
        // Reinstalling or updating restores the default service registration, so
        // setup that was already approved is repeated automatically.
        if (previous) runSetup(); else showSetup('');
    });
}());
