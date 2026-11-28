# Python 2.7 is built into this B7. Run as the Moonlight user, against its SDL.
from __future__ import print_function
import ctypes as c
import os
import sys
import time

ROOT = '/media/developer/apps/usr/palm/applications/com.limelight.webos'
# SDL_HIDAPI_IGNORE_DEVICES and SDL_GAMECONTROLLERCONFIG come from profiles.js.
os.environ['SDL_GAMECONTROLLERCONFIG_FILE'] = ROOT + '/conf/gamecontrollerdb.txt'
sdl = c.CDLL(ROOT + '/lib/backports/libSDL2-2.0.so.0')

class Guid(c.Structure):
    _fields_ = [('data', c.c_ubyte * 16)]

sdl.SDL_JoystickGetDeviceGUID.restype = Guid
sdl.SDL_JoystickPathForIndex.restype = c.c_char_p
sdl.SDL_GameControllerMappingForDeviceIndex.restype = c.c_char_p
sdl.SDL_GetError.restype = c.c_char_p

def main():
    if sdl.SDL_Init(0x2000) != 0:
        raise ValueError(sdl.SDL_GetError())
    try:
        for db in ('/assets/gamecontrollerdb_extra.txt', '/conf/gamecontrollerdb.txt'):
            sdl.SDL_RWFromFile.restype = c.c_void_p
            stream = sdl.SDL_RWFromFile(ROOT + db, 'r')
            if stream:
                sdl.SDL_GameControllerAddMappingsFromRW(c.c_void_p(stream), 1)
        paths = sys.argv[2:]
        for idx in range(sdl.SDL_NumJoysticks()):
            dev = sdl.SDL_JoystickPathForIndex(idx)
            if dev not in paths: continue
            guid = ''.join('%02x' % n for n in sdl.SDL_JoystickGetDeviceGUID(idx).data)
            mapping = sdl.SDL_GameControllerMappingForDeviceIndex(idx) or ''
            print(guid)
            print(mapping)
            if sys.argv[1] != 'learn': return
            sdl.SDL_JoystickOpen.restype = c.c_void_p
            joy = sdl.SDL_JoystickOpen(idx)
            if not joy: raise ValueError(sdl.SDL_GetError())
            instance = sdl.SDL_JoystickInstanceID(c.c_void_p(joy))
            sdl.SDL_PumpEvents()
            sdl.SDL_FlushEvents(0, 65535)
            event = c.create_string_buffer(64)
            end = time.time() + 4
            import struct
            while time.time() < end:
                while sdl.SDL_PollEvent(event):
                    kind, stamp, which = struct.unpack_from('=IIi', event.raw)
                    if which != instance: continue
                    control = ord(event.raw[12])
                    if kind == 0x603: print('b%d' % control); return
                    if kind == 0x602 and ord(event.raw[13]) in (1, 2, 4, 8):
                        print('h%d.%d' % (control, ord(event.raw[13]))); return
                    if kind == 0x600 and abs(struct.unpack_from('=h', event.raw, 16)[0]) > 16000:
                        print('a%d' % control); return
                time.sleep(.01)
            raise ValueError('No control moved during the four-second test.')
        raise ValueError('SDL did not expose this gamepad through its Linux input interface.')
    finally:
        sdl.SDL_Quit()

if __name__ == '__main__':
    try: main()
    except Exception as error:
        sys.stderr.write(str(error) + '\n')
        sys.exit(1)
