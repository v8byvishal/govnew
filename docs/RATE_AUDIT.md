# CGHS Workbook Audit — exact reconciliation (v1.0.1)

Source files (original filenames preserved byte-for-byte in the release):

| Ward | File | Bytes | SHA-256 |
|---|---|---|---|
| General | Cghs_Rate_GENERAL_WARD.xlsx | 152898 | `4b6541d6995f607f3ae217a509fac220f0b15ecbc99be4246c984fb5d91665a4` |
| Semi Private | CGHS_SEMI_PRIVATE_WARD.xlsx | 153387 | `e493be2a5e8c4669b939a436bb06ee1bc810cd0339849eb617848ff4980fee46` |
| Private | CGHS_PRIVATE_WARD.xlsx | 152894 | `b95e0e48d0341f171759eaebcbff4d228ebfa27c692b6f8bf16aaccd5bbd3cfa` |

## Per-workbook counts (identical in all three files)

| Measure | Count |
|---|---|
| Sheet rows returned by the reader | 2,596 |
| Title row (`Cghs Rate List 1500.00`) | 1 |
| Column-header row | 1 |
| **Data rows (SNo 1–2594)** | **2,594** |
| Unique SNo values | 2,594 |
| Unique CGHS codes | 2,594 (zero duplicates) |
| Codes present in all three wards (identical sets) | 2,594 |
| Description/code differences across wards (by SNo) | 0 / 0 |

## How the 2,594 codes break down

| Category | Count | Notes |
|---|---|---|
| In embedded billing table (`index.html`, unchanged) | 2,417 | Standard codes minus US001–US004 |
| Workbook-only: US001–US004 | 4 | `Unlisted.00` in every ward |
| Workbook-only: implant `IMP*` codes | 173 | See appendix; excluded from the *billing* table by the original app's code pattern, now preserved in the catalogue |
| **Total workbook codes** | **2,594** | **2,417 + 4 + 173, nothing discarded** |
| Plain numeric rate, General / Semi / Private | 2,416 / 2,417 / 2,416 | Difference is OG014 (below) |
| `Unlisted.00` rate cell (per ward) | 134 | US001–US004 + 130 `IMP*U100` codes |
| Non-plain text rate cell (General / Semi / Private) | 44 / 43 / 44 | Verbatim in catalogue `rateTexts`; never converted to a number |

## The four Unlisted (`US`) codes

- `US001` — Unspecified Code (Speciality: All specialities; sheet row 2175 in every ward; rate `Unlisted.00` in all three workbooks)
- `US002` — Unspecified Code(Medical)2 (Speciality: All specialities; sheet row 2593 in every ward; rate `Unlisted.00` in all three workbooks)
- `US003` — Drugs (Speciality: All specialities; sheet row 2594 in every ward; rate `Unlisted.00` in all three workbooks)
- `US004` — Consumables (Speciality: All specialities; sheet row 2595 in every ward; rate `Unlisted.00` in all three workbooks)

Together with the 130 `IMP*U100` implant codes, these are the 134 codes whose
merged catalogue entry is `unlisted` (no ward has any numeric or textual rate).

## Text-rate cells (preserved verbatim, never converted)

43 implant codes carry GST-inclusive text rates (identical in all three wards),
plus `OG014`, whose General/Private cells are the malformed decimals
`23512.5.00` / `25987.5.00` (Semi Private is plain `24750.00`, stored as 24750.0).
The billing table keeps its original values for OG014 (0 / 24750 / 0) — unchanged.

| Code | General | Semi Private | Private |
|---|---|---|---|
| `IMCP01` | `Rs 23,625(Inclusive of GST).00` | `Rs 23,625(Inclusive of GST).00` | `Rs 23,625(Inclusive of GST).00` |
| `IMCP02` | `Rs 12,000(Inclusive of GST).00` | `Rs 12,000(Inclusive of GST).00` | `Rs 12,000(Inclusive of GST).00` |
| `IMCP03` | `Rs 10,000(Inclusive of GST).00` | `Rs 10,000(Inclusive of GST).00` | `Rs 10,000(Inclusive of GST).00` |
| `IMCP04` | `20000(Inclusive of GST).00` | `20000(Inclusive of GST).00` | `20000(Inclusive of GST).00` |
| `IMCP05` | `22000(Inclusive of GST).00` | `22000(Inclusive of GST).00` | `22000(Inclusive of GST).00` |
| `IMCP06` | `25000(Inclusive of GST).00` | `25000(Inclusive of GST).00` | `25000(Inclusive of GST).00` |
| `IMCP07` | `34,840+GST.00` | `34,840+GST.00` | `34,840+GST.00` |
| `IMCP08` | `44,928+GST.00` | `44,928+GST.00` | `44,928+GST.00` |
| `IMCP09` | `83,200+GST.00` | `83,200+GST.00` | `83,200+GST.00` |
| `IMCP10` | `1,95,000+GST.00` | `1,95,000+GST.00` | `1,95,000+GST.00` |
| `IMCP11` | `1,75,786+GST.00` | `1,75,786+GST.00` | `1,75,786+GST.00` |
| `IMCP12` | `3,75,000+GST.00` | `3,75,000+GST.00` | `3,75,000+GST.00` |
| `IMCP13` | `4,90,000+GST.00` | `4,90,000+GST.00` | `4,90,000+GST.00` |
| `IMCP14` | `49,920+GST.00` | `49,920+GST.00` | `49,920+GST.00` |
| `IMCP15` | `23,920+GST.00` | `23,920+GST.00` | `23,920+GST.00` |
| `IMCV16` | `4,40,960+GST.00` | `4,40,960+GST.00` | `4,40,960+GST.00` |
| `IMNS12` | `837497(Inclusive of GST).00` | `837497(Inclusive of GST).00` | `837497(Inclusive of GST).00` |
| `IMNS13` | `1032586(Inclusive of GST).00` | `1032586(Inclusive of GST).00` | `1032586(Inclusive of GST).00` |
| `IMNS14` | `1124049(Inclusive of GST).00` | `1124049(Inclusive of GST).00` | `1124049(Inclusive of GST).00` |
| `IMNS15` | `1389936(Inclusive of GST).00` | `1389936(Inclusive of GST).00` | `1389936(Inclusive of GST).00` |
| `IMNS16` | `549450(Inclusive of GST).00` | `549450(Inclusive of GST).00` | `549450(Inclusive of GST).00` |
| `IMNS17` | `529898(Inclusive of GST).00` | `529898(Inclusive of GST).00` | `529898(Inclusive of GST).00` |
| `IMNS18` | `1390243(Inclusive of GST).00` | `1390243(Inclusive of GST).00` | `1390243(Inclusive of GST).00` |
| `IMOP05` | `5,800 (Inclusive of GST).00` | `5,800 (Inclusive of GST).00` | `5,800 (Inclusive of GST).00` |
| `IMOP06` | `4,500(Inclusive of GST).00` | `4,500(Inclusive of GST).00` | `4,500(Inclusive of GST).00` |
| `IMOP07` | `500(Inclusive of GST).00` | `500(Inclusive of GST).00` | `500(Inclusive of GST).00` |
| `IMOP08` | `3,500(Inclusive of GST).00` | `3,500(Inclusive of GST).00` | `3,500(Inclusive of GST).00` |
| `IMOR20` | `40000+GST.00` | `40000+GST.00` | `40000+GST.00` |
| `IMOR22` | `38740+GST.00` | `38740+GST.00` | `38740+GST.00` |
| `IMOR23` | `38740+GST.00` | `38740+GST.00` | `38740+GST.00` |
| `IMOR24` | `25860+GST.00` | `25860+GST.00` | `25860+GST.00` |
| `IMOR25` | `24090+GST.00` | `24090+GST.00` | `24090+GST.00` |
| `IMOR26` | `24280+GST.00` | `24280+GST.00` | `24280+GST.00` |
| `IMOR27` | `24280+GST.00` | `24280+GST.00` | `24280+GST.00` |
| `IMOR28` | `16960+GST.00` | `16960+GST.00` | `16960+GST.00` |
| `IMOR29` | `9550+GST.00` | `9550+GST.00` | `9550+GST.00` |
| `IMOR30` | `4090+GST.00` | `4090+GST.00` | `4090+GST.00` |
| `IMOR31` | `12960+GST.00` | `12960+GST.00` | `12960+GST.00` |
| `IMOR32` | `26546+GST.00` | `26546+GST.00` | `26546+GST.00` |
| `IMOR33` | `62770+GST.00` | `62770+GST.00` | `62770+GST.00` |
| `IMOR34` | `31220+GST.00` | `31220+GST.00` | `31220+GST.00` |
| `IMOR35` | `15870+GST.00` | `15870+GST.00` | `15870+GST.00` |
| `IMOR36` | `4090+GST.00` | `4090+GST.00` | `4090+GST.00` |
| `OG014` | `23512.5.00` | `24750.00` | `25987.5.00` |

## Appendix: the 173 implant (`IMP*`) codes

130 carry the `U100` suffix and `Unlisted.00` in every ward; 43 carry the text
rates listed above. Sheet row = SNo + 2 (title + header rows).

| Code | Sheet row | Rate cell (all wards) |
|---|---|---|
| `IMAG01U100` | 2069 | `Unlisted.00` |
| `IMAG02U100` | 2070 | `Unlisted.00` |
| `IMAG03U100` | 2071 | `Unlisted.00` |
| `IMAG04U100` | 2072 | `Unlisted.00` |
| `IMCP01` | 2019 | `Rs 23,625(Inclusive of GST).00` |
| `IMCP02` | 2020 | `Rs 12,000(Inclusive of GST).00` |
| `IMCP03` | 2021 | `Rs 10,000(Inclusive of GST).00` |
| `IMCP04` | 2022 | `20000(Inclusive of GST).00` |
| `IMCP05` | 2023 | `22000(Inclusive of GST).00` |
| `IMCP06` | 2024 | `25000(Inclusive of GST).00` |
| `IMCP07` | 2025 | `34,840+GST.00` |
| `IMCP08` | 2026 | `44,928+GST.00` |
| `IMCP09` | 2027 | `83,200+GST.00` |
| `IMCP10` | 2028 | `1,95,000+GST.00` |
| `IMCP11` | 2029 | `1,75,786+GST.00` |
| `IMCP12` | 2030 | `3,75,000+GST.00` |
| `IMCP13` | 2031 | `4,90,000+GST.00` |
| `IMCP14` | 2032 | `49,920+GST.00` |
| `IMCP15` | 2033 | `23,920+GST.00` |
| `IMCP16U100` | 2034 | `Unlisted.00` |
| `IMCP17U100` | 2035 | `Unlisted.00` |
| `IMCP18U100` | 2036 | `Unlisted.00` |
| `IMCV01U100` | 2037 | `Unlisted.00` |
| `IMCV02U100` | 2038 | `Unlisted.00` |
| `IMCV03U100` | 2039 | `Unlisted.00` |
| `IMCV04U100` | 2040 | `Unlisted.00` |
| `IMCV05U100` | 2041 | `Unlisted.00` |
| `IMCV06U100` | 2042 | `Unlisted.00` |
| `IMCV07U100` | 2043 | `Unlisted.00` |
| `IMCV08U100` | 2044 | `Unlisted.00` |
| `IMCV09U100` | 2045 | `Unlisted.00` |
| `IMCV10U100` | 2046 | `Unlisted.00` |
| `IMCV11U100` | 2047 | `Unlisted.00` |
| `IMCV12U100` | 2048 | `Unlisted.00` |
| `IMCV13U100` | 2049 | `Unlisted.00` |
| `IMCV14U100` | 2050 | `Unlisted.00` |
| `IMCV15U100` | 2051 | `Unlisted.00` |
| `IMCV16` | 2052 | `4,40,960+GST.00` |
| `IMCV17U100` | 2053 | `Unlisted.00` |
| `IMCV18U100` | 2054 | `Unlisted.00` |
| `IMCV19U100` | 2055 | `Unlisted.00` |
| `IMCV20U100` | 2056 | `Unlisted.00` |
| `IMCV21U100` | 2057 | `Unlisted.00` |
| `IMDP01U100` | 2005 | `Unlisted.00` |
| `IMDP02U100` | 2006 | `Unlisted.00` |
| `IMDP03U100` | 2007 | `Unlisted.00` |
| `IMDP04U100` | 2008 | `Unlisted.00` |
| `IMDP05U100` | 2009 | `Unlisted.00` |
| `IMDP06U100` | 2010 | `Unlisted.00` |
| `IMGS01U100` | 2058 | `Unlisted.00` |
| `IMGS02U100` | 2059 | `Unlisted.00` |
| `IMMG01U100` | 2060 | `Unlisted.00` |
| `IMMG02U100` | 2061 | `Unlisted.00` |
| `IMMG03U100` | 2062 | `Unlisted.00` |
| `IMMG04U100` | 2063 | `Unlisted.00` |
| `IMMG05U100` | 2064 | `Unlisted.00` |
| `IMMG06U100` | 2065 | `Unlisted.00` |
| `IMMG07U100` | 2066 | `Unlisted.00` |
| `IMMG08U100` | 2067 | `Unlisted.00` |
| `IMMG09U100` | 2068 | `Unlisted.00` |
| `IMNS01U100` | 2077 | `Unlisted.00` |
| `IMNS02U100` | 2078 | `Unlisted.00` |
| `IMNS03U100` | 2079 | `Unlisted.00` |
| `IMNS04U100` | 2080 | `Unlisted.00` |
| `IMNS05U100` | 2081 | `Unlisted.00` |
| `IMNS06U100` | 2082 | `Unlisted.00` |
| `IMNS07U100` | 2083 | `Unlisted.00` |
| `IMNS08U100` | 2084 | `Unlisted.00` |
| `IMNS09U100` | 2085 | `Unlisted.00` |
| `IMNS10U100` | 2086 | `Unlisted.00` |
| `IMNS11U100` | 2087 | `Unlisted.00` |
| `IMNS12` | 2088 | `837497(Inclusive of GST).00` |
| `IMNS13` | 2089 | `1032586(Inclusive of GST).00` |
| `IMNS14` | 2090 | `1124049(Inclusive of GST).00` |
| `IMNS15` | 2091 | `1389936(Inclusive of GST).00` |
| `IMNS16` | 2092 | `549450(Inclusive of GST).00` |
| `IMNS17` | 2093 | `529898(Inclusive of GST).00` |
| `IMNS18` | 2094 | `1390243(Inclusive of GST).00` |
| `IMNS19U100` | 2095 | `Unlisted.00` |
| `IMNS20U100` | 2096 | `Unlisted.00` |
| `IMNS21U100` | 2097 | `Unlisted.00` |
| `IMNS22U100` | 2098 | `Unlisted.00` |
| `IMNS23U100` | 2099 | `Unlisted.00` |
| `IMNS24U100` | 2100 | `Unlisted.00` |
| `IMNS25U100` | 2101 | `Unlisted.00` |
| `IMNS26U100` | 2102 | `Unlisted.00` |
| `IMNS27U100` | 2103 | `Unlisted.00` |
| `IMNS28U100` | 2104 | `Unlisted.00` |
| `IMNS29U100` | 2105 | `Unlisted.00` |
| `IMNS30U100` | 2106 | `Unlisted.00` |
| `IMNS31U100` | 2107 | `Unlisted.00` |
| `IMNS32U100` | 2108 | `Unlisted.00` |
| `IMNS33U100` | 2109 | `Unlisted.00` |
| `IMNS34U100` | 2110 | `Unlisted.00` |
| `IMNS35U100` | 2111 | `Unlisted.00` |
| `IMNS36U100` | 2112 | `Unlisted.00` |
| `IMNS37U100` | 2113 | `Unlisted.00` |
| `IMNS38U100` | 2114 | `Unlisted.00` |
| `IMNS39U100` | 2115 | `Unlisted.00` |
| `IMNU01U100` | 2073 | `Unlisted.00` |
| `IMNU02U100` | 2074 | `Unlisted.00` |
| `IMNU03U100` | 2075 | `Unlisted.00` |
| `IMNU04U100` | 2076 | `Unlisted.00` |
| `IMOP01U100` | 2011 | `Unlisted.00` |
| `IMOP02U100` | 2012 | `Unlisted.00` |
| `IMOP03U100` | 2013 | `Unlisted.00` |
| `IMOP05` | 2014 | `5,800 (Inclusive of GST).00` |
| `IMOP06` | 2015 | `4,500(Inclusive of GST).00` |
| `IMOP07` | 2016 | `500(Inclusive of GST).00` |
| `IMOP08` | 2017 | `3,500(Inclusive of GST).00` |
| `IMOP09U100` | 2018 | `Unlisted.00` |
| `IMOR01U100` | 2116 | `Unlisted.00` |
| `IMOR02U100` | 2117 | `Unlisted.00` |
| `IMOR03U100` | 2118 | `Unlisted.00` |
| `IMOR04U100` | 2119 | `Unlisted.00` |
| `IMOR05U100` | 2120 | `Unlisted.00` |
| `IMOR06U100` | 2121 | `Unlisted.00` |
| `IMOR07U100` | 2122 | `Unlisted.00` |
| `IMOR08U100` | 2123 | `Unlisted.00` |
| `IMOR09U100` | 2124 | `Unlisted.00` |
| `IMOR10U100` | 2125 | `Unlisted.00` |
| `IMOR11U100` | 2126 | `Unlisted.00` |
| `IMOR12U100` | 2127 | `Unlisted.00` |
| `IMOR13U100` | 2128 | `Unlisted.00` |
| `IMOR14U100` | 2129 | `Unlisted.00` |
| `IMOR15U100` | 2130 | `Unlisted.00` |
| `IMOR16U100` | 2131 | `Unlisted.00` |
| `IMOR17U100` | 2132 | `Unlisted.00` |
| `IMOR18U100` | 2133 | `Unlisted.00` |
| `IMOR19U100` | 2134 | `Unlisted.00` |
| `IMOR20` | 2135 | `40000+GST.00` |
| `IMOR21U100` | 2136 | `Unlisted.00` |
| `IMOR22` | 2137 | `38740+GST.00` |
| `IMOR23` | 2138 | `38740+GST.00` |
| `IMOR24` | 2139 | `25860+GST.00` |
| `IMOR25` | 2140 | `24090+GST.00` |
| `IMOR26` | 2141 | `24280+GST.00` |
| `IMOR27` | 2142 | `24280+GST.00` |
| `IMOR28` | 2143 | `16960+GST.00` |
| `IMOR29` | 2144 | `9550+GST.00` |
| `IMOR30` | 2145 | `4090+GST.00` |
| `IMOR31` | 2146 | `12960+GST.00` |
| `IMOR32` | 2147 | `26546+GST.00` |
| `IMOR33` | 2148 | `62770+GST.00` |
| `IMOR34` | 2149 | `31220+GST.00` |
| `IMOR35` | 2150 | `15870+GST.00` |
| `IMOR36` | 2151 | `4090+GST.00` |
| `IMOR37U100` | 2152 | `Unlisted.00` |
| `IMOR38U100` | 2153 | `Unlisted.00` |
| `IMOR39U100` | 2154 | `Unlisted.00` |
| `IMOR40U100` | 2155 | `Unlisted.00` |
| `IMOR41U100` | 2156 | `Unlisted.00` |
| `IMOR42U100` | 2157 | `Unlisted.00` |
| `IMOR43U100` | 2158 | `Unlisted.00` |
| `IMOR44U100` | 2159 | `Unlisted.00` |
| `IMOR45U100` | 2160 | `Unlisted.00` |
| `IMOR46U100` | 2161 | `Unlisted.00` |
| `IMOR47U100` | 2162 | `Unlisted.00` |
| `IMOR48U100` | 2163 | `Unlisted.00` |
| `IMOR49U100` | 2164 | `Unlisted.00` |
| `IMOR50U100` | 2165 | `Unlisted.00` |
| `IMOR51U100` | 2166 | `Unlisted.00` |
| `IMOR52U100` | 2167 | `Unlisted.00` |
| `IMOR53U100` | 2168 | `Unlisted.00` |
| `IMOR54U100` | 2169 | `Unlisted.00` |
| `IMOR55U100` | 2170 | `Unlisted.00` |
| `IMOR56U100` | 2171 | `Unlisted.00` |
| `IMOR57U100` | 2172 | `Unlisted.00` |
| `IMOR58U100` | 2173 | `Unlisted.00` |
| `IMOR59U100` | 2174 | `Unlisted.00` |
| `IMPP01U100` | 2002 | `Unlisted.00` |
| `IMRP01U100` | 2003 | `Unlisted.00` |
| `IMRP02U100` | 2004 | `Unlisted.00` |

Generated from the three workbooks at audit time; `tools/build_rates.py`
re-verifies the embedded-table subset on every build (0 mismatches required).
