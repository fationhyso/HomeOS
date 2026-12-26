#!/bin/sh
# Removes the apps the real checks install. Only touches the throwaway machine.
exec "$(dirname "$0")/ssh.sh" 'for a in alpha beta gamma; do sudo docker rm -f $a; sudo docker network rm ${a}_default; sudo rm -rf /var/lib/casaos/apps/$a /DATA/AppData/$a; done >/dev/null 2>&1; echo clean'
