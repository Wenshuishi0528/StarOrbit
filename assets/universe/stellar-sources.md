# Gaia DR3 stellar layer

This layer contains 192,455 distinct measured Gaia DR3 sources, epoch J2016.0, in the three-dimensional solar and Galactic neighbourhood. It is a distance-qualified sample with a deliberate enhancement near the Sun. It is unsuitable for estimating underlying stellar density or comparing completeness across distances.

## Selection and reproduction

The source table is the [German Astrophysical Virtual Observatory's Gaia DR3 lite](https://dc.g-vo.org/tableinfo/gaia.dr3lite). The two disjoint-in-purpose but overlapping-in-membership selections both require positive parallax uncertainty, parallax at least five times its formal error, RUWE below 1.4 and an available Gaia G magnitude.

| Selection | Additional conditions | Source count |
| --- | --- | ---: |
| Solar neighbourhood | Parallax at least 10 mas and either parallax at least 25 mas or Gaia random_index below 450,000,000 | 92,588 |
| All-sky sample | Gaia random_index below 1,000,000 | 100,048 |
| In both selections | Exact 64-bit source_id match | 181 |

Run `node assets/universe/stellar-fetch.mjs` with Node.js and curl to download and pack the snapshot. An optional first argument specifies a reusable local cache directory for interrupted downloads. Each query interval has an explicit row limit and recursive splitting if needed. The packed JSON includes both original ADQL selection expressions. Its SHA-256 is `778386ee475c49e986de016f69d9f8e32a87b53d631246790b31531b9bd8f931`. For cached CSV inputs, run `node assets/universe/stellar-prepare.mjs CACHE_DIR PATH_TO_HIPPARCOS_CROSSMATCH_GZIP`.

The atlas converts distance to Julian light-years using 3261.563777167433 divided by the parallax in milliarcseconds and converts RA/Dec to ICRS Cartesian coordinates. The distance estimate is an uncorrected inverse parallax. Formal error cuts reduce uncertainty but do not remove parallax bias, unresolved binaries or catalogue contamination. The measured G magnitude and BP−RP colour index set map-symbol brightness and approximate colour. Missing colour is neutral. Reference-epoch positions are fixed. Sources with direction only have no assigned 3D position.

The packed 22-byte little-endian rows contain uint64 source_id, three float32 Cartesian coordinates in light-years and two quantised bytes for G and BP−RP. Source IDs remain exact through packing, search and selection. The fixed-angle rendering uses a minimum symbol size for faint stars. In the regular view, bright sources and an interleaved sample supply the background. The expanded view draws the local catalogue. Near the Sun, measured [Hipparcos2 best-neighbour cross-matches](https://gaia.aip.de/metadata/gaiadr3/hipparcos2_best_neighbour/) with the existing Hipparcos layer are drawn once. The cross-match identifies 15,719 Gaia counterparts in the existing Hipparcos layer, including 2,484 in the bundled Gaia selection. Source IDs and astrometry are shared by EDR3 and DR3. [Gaia DR3 release documentation](https://gea.esac.esa.int/archive/documentation/GDR3/).

The optional online view queries GAVO TAP in a one-degree-radius cone centred on the target's direction as seen from the Sun. When centred on the Sun, the direction follows the camera. Queries use the same astrometric quality cuts and retrieve the next 1,500 matches in exact source ID order, to a maximum of six pages per cone. A conservative HEALPix cover selects identifier intervals before an exact spherical cone test. The renderer overlays current-field measurements and deduplicates against loaded measurements by Gaia ID. Navigating outside the Milky Way suspends these queries. Catalogue pagination and this sample do not assign positions to Gaia's direction-only sources.

## Attribution

This work has made use of data from the European Space Agency (ESA) mission Gaia, processed by the Gaia Data Processing and Analysis Consortium (DPAC). Funding for DPAC has been provided by national institutions, in particular the institutions participating in the Gaia Multilateral Agreement. Gaia Collaboration et al. (2023), *Gaia Data Release 3: Summary of the content and survey properties*, A&A 674, A1. StarOrbit selects catalogue rows and converts, quantises and renders these measurements. [Data release and usage licence CC BY-NC 3.0 IGO](https://gaia.aip.de/metadata/gaiadr3/) · [release paper](https://doi.org/10.1051/0004-6361/202243940) · [ESA acknowledgments](https://www.cosmos.esa.int/web/gaia/credits).
