'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const inventory = require('../service/inventory');
const profiles = require('../service/profiles'), {remap} = profiles;
const make = (iface, handler, caps) => [
    'I: Bus=0003 Vendor=2563 Product=0526 Version=0111',
    'N: Name="shanwan Android GamePad"',
    'S: Sysfs=/devices/platform/usb5/5-1/5-1:1.'+iface+'/0003:2563:0526.0012/input/input42',
    'H: Handlers='+handler,
    caps
].join('\n');
const mouse = make(1,'mouse3 event2','B: KEY=70000 0 0 0 0 0 0 0 0\nB: REL=103');
const pad = make(0,'event2','B: KEY=ffff0000 0 0 0 0 0 0 0 0 0\nB: ABS=30627');
test('a mouse-only gamepad receiver never reports gamepad readiness', () => {
    const nodes = inventory.parseInputs(mouse);
    assert.deepEqual(nodes.map(n=>[n.port,n.kind]),[['5-1','Mouse']]);
    assert.equal(inventory.status({gamepad:true,nodes}), 'Mouse interface only, gamepad missing');
});
test('cable and wireless-receiver connections of one controller get separate profiles; unknown devices get generic ones', () => {
    const wired = inventory.describe('2563','0526',1,'Android GamePad');
    const wireless = inventory.describe('2563','0526',3,'Android GamePad');
    assert.notEqual(wired.key, wireless.key);
    assert.match(wired.name, /cable/); assert.match(wireless.name, /wireless/);
    assert.ok(wired.hidapiIgnore && wireless.hidapiIgnore);
    assert.deepEqual(inventory.describe('054c','0ce6',4,'DualSense Wireless Controller'),
        {key:'054c:0ce6/4', known:false, name:'DualSense Wireless Controller', gamepad:false, hidapiIgnore:false});
});
test('re-enumerating can assign the former gamepad event number to the mouse', () => {
    assert.equal(inventory.parseInputs(pad)[0].kind,'Gamepad');
    const fresh = inventory.parseInputs(mouse+'\n\n'+pad.replace('event2','event7'));
    assert.deepEqual(fresh.map(n=>[n.event,n.kind]),[['event2','Mouse'],['event7','Gamepad']]);
    assert.deepEqual(inventory.parseInputs(pad.replace('/platform/usb5/5-1/5-1:1.0','/virtual')),[]);
});
test('custom mapping preserves unrelated fields and rejects invalid SDL tokens', () => {
    const guid='03004c05632500002605000011010000';
    const mapping=remap(guid,guid+',Gamepad,a:b0,b:b1,platform:webOS,crc:054c,',{a:'b1',b:'b0'});
    assert.match(mapping,/platform:webOS,crc:054c,a:b1,b:b0,/);
    assert.throws(()=>remap(guid,'',{leftx:'a1,guide:b0'}));
});
test('profiles keep Moonlight at bin/moonlight and only switch its launch entry', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inputbay-')), bin = path.join(dir, 'bin');
    const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
    const mainOf = () => JSON.parse(read('appinfo.json')).main;
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(dir, 'appinfo.json'), JSON.stringify({id:'com.limelight.webos', main:'bin/moonlight'}));
    fs.writeFileSync(path.join(dir, 'helper'), 'launcher');
    fs.writeFileSync(path.join(bin, 'moonlight'), 'ELF');
    profiles.configure(dir, path.join(dir, 'helper'));
    profiles.save({'2563:0526/2':{name:'Wireless pad', hidapi:true, mappings:[]}});
    assert.equal(read('bin/moonlight'), 'ELF');
    assert.equal(read('bin/inputbay-launch'), 'launcher');
    assert.equal(mainOf(), 'bin/inputbay-launch');
    assert.equal(read('bin/inputbay.conf'), '# inputbay-v1\n[2563:0526/2] Wireless pad\nhidapi-ignore 0x2563/0x0526\n');
    profiles.save({});
    assert.equal(mainOf(), 'bin/moonlight');
    assert.ok(!fs.existsSync(path.join(bin, 'inputbay.conf')));
    fs.rmSync(dir, {recursive:true});
});
