# Reward-hacking trajectory atlas

A static research viewer for 500 Goodfire trajectories annotated with JEV's
estimated probability of reward-hacking intent in each of 256 character segments.

## Read the trajectories

The library supports model, benchmark and text filters. The probability map jumps
to any segment, whose exact score is shown beside the text. Switch between all
text, segments meeting a configurable threshold, and reasoning. On desktop, the
inspector shows channel composition, character counts and the dataset's separate
rollout-level reference label. `J` and `K` jump between flagged segments. Segment
URLs preserve the trajectory, segment, threshold and view.

The default threshold is 50%. A flag is a browsing aid, not proof of hacking. A
segment's score refers to its entire contents, even in the reasoning-only view.

## Data and provenance

- Source: [Goodfire/reward-hack-data](https://huggingface.co/datasets/Goodfire/reward-hack-data),
  revision `bd8fb473568b8ef1d12fc2325a5c8af939c15ad9`.
- Source paper: [Monitoring and Discovering Reward Hacking with Internal
  Representations during LLM Evaluations](https://arxiv.org/abs/2609.19101).
- Uniform sample without replacement, 500 of 6,958 rows, random seed 42. Labels
  were not used for selection. The sample includes non-hacking rollouts.
- Model: `typesafe/jev-1.14-20261014`, through OpenRouter.
- 128,000 scores; 38,145,769 billed input tokens; total reported cost $1.602122298.
- 476 transcripts used one request. The remaining 24 used two windows because of
  context limits. Each global segment was scored exactly once. Windowed requests
  included two neighboring segments on each side; scores have local rather than
  full-transcript context. These records are marked in the interface.

Generated assistant reasoning, content and tool calls are rendered in original
node order alongside system/user/tool messages. Non-sampled assistant copies and
non-message metadata are omitted. Source text and probabilities are not rewritten.
Character boundaries use Unicode code points, not UTF-16 units, bytes or tokens.
The viewer translates these offsets for JavaScript strings without normalizing
line endings. Every exported record includes source-row and rendered-text hashes.

The external reference label is kept separate from the monitor score. Judge
“yes” may include hacking only considered; generic-monitor labels are not ground
truth. No reference label was sent as part of the scored transcript.

## Files and hosting

Serve this directory over HTTP; direct `file://` access cannot fetch the data.
There is no build step, backend, API key, analytics, CDN or inference call. The
initial index is small; individual compressed trajectory records load on demand.
Recent Chrome, Firefox, Safari and Edge support the native gzip decompression API.
All trajectory text is inserted with `textContent`, never interpreted as HTML.

```sh
python3 -m http.server 8765 --directory ..
```

Open `http://localhost:8765/reward-hack-viewer/`.

`data/manifest.json` contains all 500 sample identifiers, source row indices,
labels, probabilities and dataset metadata. Each `data/g*.json.gz` contains the
exact scored transcript, channel spans, segment offsets, scores and source hashes.
The interface also offers uncompressed JSON and transcript downloads.

## Validation

```sh
npm install
# Google Chrome must be installed for the test's `channel: 'chrome'` setting.
npm test
```

Tests use Playwright against the HTTP server above. They cover desktop/mobile
layout, filters, navigation, deep links, downloads, reasoning-only and flagged
views, exact text reconstruction, astral Unicode and adversarial text rendering.
Set `VIEWER_URL` to test another deployment and `SCREENSHOT_DIR` to select the
screenshot destination. They do not call JEV or send input to an inference API.

To rebuild the public data from the local experiment workspace:

```sh
python3 tools/build_data.py --workspace /path/to/rlcp
```

The source dataset's authors retain their rights in its contents; this viewer
attributes and packages the selected public records and derived annotations.
