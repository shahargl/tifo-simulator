"""Reproducible, targeted access to official MakeHuman CC0 source data.

The archive has a stable central directory; don't download a 267 MiB asset pack
to extract a shirt. zipfile takes care of member CRC verification.
"""
import functools
import hashlib
import io
import json
import pathlib
import subprocess
import sys
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
CACHE = HERE / ".source"
REV = "a8bc2d54ff0ac92e78ff71431b1023eda42bf482"
ZIP = "https://files2.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip"
LOCK = HERE / "sources.lock.json"
EXPECTED = json.loads(LOCK.read_text()) if LOCK.exists() else {}
USED = {}


def fetch(*args):
    return subprocess.check_output(["curl", "--retry", "4", "--retry-all-errors",
                                    "--connect-timeout", "18", "-fLsS", *args])


class RemoteArchive(io.RawIOBase):
    def __init__(self):
        self.size = 280737770
        self.at = 0
        self.blocks = []

    def seekable(self):
        return True

    def seek(self, offset, whence=0):
        self.at = (0, self.at, self.size)[whence] + offset
        return self.at

    def tell(self):
        return self.at

    def read(self, size=-1):
        start = self.at
        end = self.size if size < 0 else min(start + size, self.size)
        if end <= start:
            return b""
        for low, data in self.blocks:
            if low <= start and end <= low + len(data):
                self.at = end
                return data[start-low:end-low]
        # zipfile asks separately for the local header (30 bytes) and data.
        stop = min(self.size, max(start + 65536, end))
        data = fetch("--range", f"{start}-{stop-1}", ZIP)
        if len(data) != stop-start:
            raise RuntimeError("Mirror did not return requested range")
        self.blocks = [(start, data)] + self.blocks[:2]
        self.at = end
        return data[:end-start]


@functools.cache
def archive():
    return zipfile.ZipFile(RemoteArchive())


def source(path, *, github=False):
    key = ("upstream/" if github else "pack/") + path
    local = CACHE / key
    if not local.exists():
        local.parent.mkdir(exist_ok=True, parents=True)
        if github:
            data = subprocess.check_output([
                "gh", "api", "-H", "Accept: application/vnd.github.raw+json",
                f"repos/makehumancommunity/makehuman/contents/makehuman/data/{path}?ref={REV}"])
        else:
            data = archive().read(path)
        local.write_bytes(data)
    data = local.read_bytes()
    USED[key] = hashlib.sha256(data).hexdigest()
    if EXPECTED and EXPECTED.get(key) != USED[key]:
        raise ValueError(f"Unrecognized or changed source: {key}")
    return data


def main():
    if len(sys.argv) > 1:
        for key in sys.argv[1:]:
            matches = [p for p in archive().namelist() if key.lower() in p.lower()]
            print("\n".join(matches))
    else:
        print("\n".join(archive().namelist()))


if __name__ == "__main__":
    main()
