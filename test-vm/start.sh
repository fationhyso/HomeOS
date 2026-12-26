#!/bin/sh
# Starts a throwaway Debian machine for testing HomeOS on a real CasaOS engine.
# QEMU runs inside Docker. Only this computer can reach it: web on 8180, ssh on 8122.
set -e
cd "$(dirname "$0")"; mkdir -p ../.cache/vm; cd ../.cache/vm
name=debian-12-genericcloud-amd64.qcow2 site=https://cloud.debian.org/images/cloud/bookworm/latest
[ -f key ] || ssh-keygen -q -t ed25519 -N '' -C homeos-test -f key
if [ ! -f base.qcow2 ]; then
  curl -fsSL "$site/$name" -o "$name"
  curl -fsSL "$site/SHA512SUMS" | grep " $name\$" | sha512sum -c -
  mv "$name" base.qcow2
fi
printf 'instance-id: homeos-test\nlocal-hostname: homeos-test\n' > meta-data
cat > user-data <<EOF
#cloud-config
users:
  - name: tester
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    ssh_authorized_keys: ["$(cat key.pub)"]
EOF
docker build -q -t homeos-test-vm ../../test-vm >/dev/null
# Its own address range: Docker inside the machine uses 172.17.x, the same as Docker here, and replies would get lost.
docker network inspect homeos-test-net >/dev/null 2>&1 || docker network create --subnet 10.99.77.0/24 homeos-test-net >/dev/null
docker run -d --rm --name homeos-test-vm --network homeos-test-net --ip 10.99.77.10 --memory 2600m --device /dev/kvm -v "$PWD:/vm" -w /vm \
  -p 127.0.0.1:8180:8180 -p 127.0.0.1:8122:8122 homeos-test-vm sh -c '
  [ -f disk.qcow2 ] || qemu-img create -q -f qcow2 -b base.qcow2 -F qcow2 disk.qcow2 14G
  genisoimage -quiet -output seed.iso -volid cidata -joliet -rock user-data meta-data
  exec qemu-system-x86_64 -enable-kvm -cpu host -smp 3 -m 2048 -display none -serial file:console.log \
    -drive file=disk.qcow2,if=virtio -drive file=seed.iso,if=virtio,media=cdrom \
    -nic user,model=virtio-net-pci,hostfwd=tcp::8180-:80,hostfwd=tcp::8122-:22' >/dev/null
echo "Starting. Connect with: test-vm/ssh.sh"
