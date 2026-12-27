"""The repo is public: fail if a credential is about to be committed or shipped."""

import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOKENS = re.compile(
    rb"sk-(?:or-v1-)?[A-Za-z0-9]{24,}|hf_[A-Za-z0-9]{24,}|ntn_[A-Za-z0-9]{24,}|gh[pousr]_[A-Za-z0-9]{30,}"
    rb"|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{30,}|GOCSPX-[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}"
    rb"|xox[abprs]-[0-9A-Za-z-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----\s+[A-Za-z0-9+/]{40,}"
)


class Leaks(unittest.TestCase):
    def test_no_credentials_in_the_repo(self):
        files = subprocess.check_output(
            # safe.directory: the folder may belong to another user of this computer.
            ["git", "-c", f"safe.directory={ROOT}", "ls-files", "-co", "--exclude-standard", "-z"], cwd=ROOT, text=True
        ).split("\0")
        found = [f for f in files if f and (ROOT / f).is_file() and TOKENS.search((ROOT / f).read_bytes())]
        self.assertEqual(found, [])

    def test_docker_build_sees_only_listed_files(self):
        rules = [r for r in (ROOT / ".dockerignore").read_text().splitlines() if r and not r.startswith("#")]
        self.assertEqual(rules[0], "*")
        for rule in rules[1:]:
            self.assertRegex(rule, r"^!(agent|server|bridge|deploy/docker)/(\*\.py|\w+\.(py|lock|sh))$")


if __name__ == "__main__":
    unittest.main()
