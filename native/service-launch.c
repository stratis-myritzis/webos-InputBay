// Started by the service hub as root. Drop all root credentials before running app files.
#define _GNU_SOURCE
#include <grp.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <unistd.h>
int main(void) {
    struct stat jail;
    const gid_t compositor = 505;
    if (stat("/var/palm/jail/com.limelight.webos", &jail) || !S_ISDIR(jail.st_mode) ||
        jail.st_uid < 5000 || jail.st_gid != 5000) return 1;
    if (setgroups(1, &compositor) || setgid(jail.st_gid) || setuid(jail.st_uid)) return 1;
    execl("/bin/sh", "sh",
          "/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/run-js-service",
          "-n", "/media/developer/apps/usr/palm/services/com.inputbay.app.service", (char *)0);
    return 1;
}
