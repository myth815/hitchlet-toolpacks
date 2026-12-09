#!/bin/sh
set -eu
content_kib=$(du -sk /stage | cut -f1)
inodes=$(find /stage | wc -l)
# Allocate room for layout, then shrink the unmounted disk to its minimum.
bytes=$(( (content_kib + content_kib / 8 + 8192) * 1024 ))
truncate -s "$bytes" /output/toolpack.ext4
mke2fs -q -F -t ext4 -b 4096 -m 0 -O '^has_journal' -N "$((inodes + 256))" \
  -E root_owner=0:0 -d /stage /output/toolpack.ext4
e2fsck -pf /output/toolpack.ext4
resize2fs -M /output/toolpack.ext4
e2fsck -fn /output/toolpack.ext4
