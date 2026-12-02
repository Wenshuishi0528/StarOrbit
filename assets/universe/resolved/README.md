# Resolved stellar fields

| Field | Source rows | Distinct identifiers | Photometry | Model depth |
| --- | ---: | ---: | --- | --- |
| M31 | 371,781 | 371,511 | V, B−V | Intersection of the measured line of sight with the inclined model disk |
| M33 | 146,622 | 146,529 | V, B−V | Same construction with the M33 disk |
| Large Magellanic Cloud | 4,713 | 4,713 | Intensity-mean V, V−I | Nominal LMC distance along the measured line of sight |
| Small Magellanic Cloud | 4,954 | 4,954 | Intensity-mean V, V−I | Nominal SMC distance along the measured line of sight |

## Observations and attribution

Massey, Olsen, Hodge, Strong, Jacoby, Schlingman & Smith (2006), *A Survey of Local Group Galaxies Currently Forming Stars. I*. The LGGS point-source catalogs cover fields toward M31 and M33. The fields contain foreground stars as well as galaxy members. The original tables include 270 and 93 repeated identifiers respectively. Each named source has one map symbol, using the photometry of its first published entry. Integer sexagesimal fields preserve the original identifiers, including seconds that round to 60.0. [Authors’ paper](https://arxiv.org/abs/astro-ph/0602128) · [CDS/VizieR catalog and credit](https://doi.org/10.26093/cds/vizier.51312478) · [VizieR data terms](https://cds.unistra.fr/vizier-org/licences_vizier.html)

Soszyński et al. (2015), *The OGLE Collection of Variable Stars. Classical Cepheids in the Magellanic System*, Acta Astronomica 65, 297, with the 2017 extension and subsequent catalog corrections. The files include the full identified classical Cepheid lists from the LMC and SMC directories retrieved on 2026-12-02. Photometry is joined across pulsation-mode tables by OGLE identifier. A missing band retains a missing-value marker. The colors are a visualization of measured color indices. [2015 catalog paper](https://arxiv.org/abs/1601.01318) · [2017 extension](https://arxiv.org/abs/1706.09452) · [LMC data and citation instructions](https://ogle.astrouw.edu.pl/ogle/ogle4/OCVS/lmc/cep/) · [SMC data and citation instructions](https://ogle.astrouw.edu.pl/ogle/ogle4/OCVS/smc/cep/)

Positions are heliocentric J2000 directions. Individual line-of-sight distances are unconstrained by the fields used here. Zooming in from another angle reveals the adopted depth model. An LGGS measurement coincident in direction with the galaxy remains a field source of uncertain membership.

## Rebuilding the four per-host files

1. Export columns `LGGS,Vmag,B-V` of VizieR tables `J/AJ/131/2478/table4` and `table5` in source-record order. Save the files as `table4.tsv` and `table5.tsv`. The generator also accepts non-overlapping `recno` ranges as `part-4-1.tsv`, `part-4-20001.tsv` and so on for either table. [Example TSV query](https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=J/AJ/131/2478/table4&-out=LGGS,Vmag,B-V&recno=1..20000&-out.max=20000)
2. Download each OGLE directory’s `ident.dat` and every `cep*.dat` parameter file. Prefix each filename with `lmc-` or `smc-` and put the resulting inputs in the same directory.
3. Run `node assets/universe/resolved/prepare.mjs <input-directory>` from the repository. The generator checks source row and distinct-identifier counts before packing each file. Run `node tests/universe-resolved-stars.mjs` to verify measurements against four identified sources, both depth models, picking, labels and level of detail.

Each JSON contains a base64 gzip stream of little-endian columns. Right ascension (HHMMSSss) and declination (signed DDMMSSs) are int32. V and color are signed int16 in millimagnitudes with −32768 marking missing data. OGLE adds a uint16 catalog suffix. Level-of-detail ordering combines measured V and a stable coordinate hash to spread symbols across the fields. Enabling all catalog stars draws the complete set of unique identifiers for each resolved field in view.
