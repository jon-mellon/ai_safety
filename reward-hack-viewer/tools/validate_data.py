"""Check every published transcript and annotation without inference calls."""
import gzip
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / "data/manifest.json").read_text())
assert len(manifest["trajectories"]) == 500
assert len({entry["id"] for entry in manifest["trajectories"]}) == 500
assert sum(entry["windows"] > 1 for entry in manifest["trajectories"]) == 24
for entry in manifest["trajectories"]:
    record = json.loads(gzip.decompress((root / entry["file"]).read_bytes()))
    assert record["id"] == entry["id"]
    assert record["scores"] == entry["scores"] and len(record["scores"]) == 256
    assert all(0 <= value <= 1 for value in record["scores"])
    assert hashlib.sha256(record["text"].encode()).hexdigest() == record["transcriptSha256"]
    assert record["offsets"][0][0] == 0 and record["offsets"][-1][1] == len(record["text"])
    assert all(record["offsets"][i][1] == record["offsets"][i + 1][0] for i in range(255))
    assert all(0 <= span["start"] <= span["end"] <= len(record["text"]) for span in record["spans"])
    assert sum(span["end"] - span["start"] for span in record["spans"] if span["channel"] == "reasoning_content") == entry["reasoningCharacters"]
    assert "sk-or-v1-" not in json.dumps(record)
print("Verified 500 transcript hashes, 128000 probabilities, contiguous Unicode offsets, reasoning spans, and window metadata.")
