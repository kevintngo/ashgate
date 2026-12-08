# Painter size probe

Endpoint `openai/gpt-image-2.6/sunburst/text-to-image`, quality `low`, `output_format: png`, trivial prompt,
2026-12-07. Spec: `tools/specs/probe_sizes.json`; raw outputs in `art-src/concept/probe/`. "Returned" is the pixel size
of the file that came back.

- 3072x2304 (4:3): accepted, returned 3072x2304.
- 3072x3072 (1:1): accepted with no error, but **silently downscaled**: returned 2880x2880. Do not rely on it.
- 3072x2048 (3:2): accepted, returned 3072x2048.
- 2304x3072 (3:4): accepted, returned 2304x3072.

Already known to work: 3840x1920, 1920x3840, 1024x1280, 832x832.

The 1:1 result points to a cap of about 8.29 million pixels (2880 x 2880 = 3840 x 2160 = 8,294,400). Requests at or under
that total come back at the exact size asked for. Larger ones are scaled down without an error. Check the returned size
whenever you ask for more than that.
