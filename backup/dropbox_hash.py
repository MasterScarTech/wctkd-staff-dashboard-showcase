#!/usr/bin/env python3
"""Print the Dropbox content_hash of local file(s): sha256 over the concatenated
sha256 digests of each 4 MiB block. Compare with the content_hash returned by the
Dropbox connector's download_link / get_file_metadata to prove an upload is byte-exact."""
import hashlib, sys
for p in sys.argv[1:]:
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        while (b := f.read(4 * 1024 * 1024)):
            h.update(hashlib.sha256(b).digest())
    print(f"{p} {h.hexdigest()}")
