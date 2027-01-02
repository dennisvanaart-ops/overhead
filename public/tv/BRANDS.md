# Offline airline logos

Existing catalog.js artwork is retained. The supplementary brands.js contains original PNG assets from https://github.com/Jxck-S/airline-logos, pinned to commit e0b218991caef4832e0db911136173e8eead942a. Original marks and colours are retained; ownership remains with the respective airlines and operators. See the upstream README for provenance.

Every source URL, original file hash and dimensions are recorded in airline-brands-manifest.json. Rebuild with scripts/vendor_airline_brands.py; ordinary app builds and runtime never download logo assets. No ADS-B or other flight-data requests are added.

All 183 airline codes already registered in the app are covered. The separate coverage check fails if a newly registered airline has no verified logo. Unknown operators retain the existing truthful text fallback; no replacement logo is invented.

The original family aliases (Cityhopper, easyJet variants, Transavia France and Ryanair UK) are restored from the earlier fixed TV source. Existing SVG logo artwork is preferred; supplementary assets use a light backing, while the original bright Ryanair mark retains its dark backing. Dark original marks receive a contrasting light backing without recolouring them.

# Nest QR recovery

The eight-screen access limit and request authorization stay unchanged. Four
positively identified, closed agent verification sessions are retired by their
recorded hashes; every other saved screen and all flight records are preserved.
The source verifier for each retired record is recorded alongside its hash.
No actual screen capability is stored in this repository.

Nest receives one private screen ID persisted on the Pi, independent of temporary
Cast/browser storage. This ID is never committed or printed. A temporary QR error
remains visible and can be retried immediately, with automatic bounded retries.
Future maintenance must retire only demonstrably closed test sessions; do not
clear all screens or expand the access limit without explicit approval.
