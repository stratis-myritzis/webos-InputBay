// A small ARM launcher, installed as Moonlight's bin/inputbay-launch and set as
// Moonlight's appinfo "main". Moonlight itself must keep running from
// bin/moonlight: its luna-service2 role, which grants access to the media
// pipeline, is bound to that exact executable path.
#define _GNU_SOURCE
#include <errno.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static void append_hint(const char *name, const char *value, const char *sep) {
    const char *old = getenv(name);
    if (!old || !*old) { setenv(name, value, 1); return; }
    char *combined = NULL;
    if (asprintf(&combined, "%s%s%s", old, sep, value) >= 0) {
        setenv(name, combined, 1);
        free(combined);
    }
}

int main(int argc, char **argv) {
    (void)argc;
    char path[PATH_MAX];
    ssize_t len = readlink("/proc/self/exe", path, sizeof(path) - 1);
    if (len < 0 || len >= (ssize_t)sizeof(path) - 1) return 126;
    path[len] = 0;
    char *slash = strrchr(path, '/');
    if (!slash) return 126;
    *slash = 0;
    char original[PATH_MAX], config[PATH_MAX];
    if (snprintf(original, sizeof(original), "%s/moonlight", path) >= (int)sizeof(original) ||
        snprintf(config, sizeof(config), "%s/inputbay.conf", path) >= (int)sizeof(config)) return 126;
    FILE *file = fopen(config, "r");
    if (file) {
        char line[2048];
        while (fgets(line, sizeof(line), file)) {
            unsigned vid, pid;
            char extra, usb_id[16];
            line[strcspn(line, "\r\n")] = 0;
            if (sscanf(line, "hidapi-ignore 0x%4x/0x%4x%c", &vid, &pid, &extra) == 2) {
                snprintf(usb_id, sizeof(usb_id), "0x%04x/0x%04x", vid, pid);
                const char *ignored = getenv("SDL_HIDAPI_IGNORE_DEVICES");
                if (!ignored || !strstr(ignored, usb_id))
                    append_hint("SDL_HIDAPI_IGNORE_DEVICES", usb_id, ",");
            } else if (strlen(line) > 33 && strspn(line, "0123456789abcdef") == 32 && line[32] == ',')
                append_hint("SDL_GAMECONTROLLERCONFIG", line, "\n");
        }
        fclose(file);
    }
    argv[0] = original;
    execv(original, argv);
    perror("launch Moonlight");
    return 126;
}
