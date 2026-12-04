"""Give a disposable copy of dist a synthetic release identity for receiver tests."""
import json


def label_fixture(directory, commit):
    path = directory / "release.json"
    marker = json.loads(path.read_bytes())
    marker["commit"] = commit
    path.write_text(json.dumps(marker))
