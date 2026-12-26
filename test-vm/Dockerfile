FROM debian:bookworm-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends qemu-system-x86 qemu-utils genisoimage openssh-client >/dev/null && rm -rf /var/lib/apt/lists/*
