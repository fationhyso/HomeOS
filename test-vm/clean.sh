#!/bin/sh
# Removes the apps the real checks install. Only touches the throwaway machine.
exec "$(dirname "$0")/ssh.sh" 'sudo docker rm -f alpha beta >/dev/null 2>&1; sudo docker network rm alpha_default beta_default >/dev/null 2>&1; sudo rm -rf /var/lib/casaos/apps/alpha /var/lib/casaos/apps/beta /DATA/AppData/alpha /DATA/AppData/beta; echo clean'
