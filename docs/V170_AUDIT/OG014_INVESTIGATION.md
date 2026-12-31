# OG014 Investigation (no automatic repair)

- **general** (`Cghs_Rate_GENERAL_WARD.xlsx`, source row 1497): description “Exploration of abdominal Haematoma (after laparotomy/ LSCS)”, speciality “Obstetrics And Gynaecology Procedure”, raw rate cell `23512.5.00`
- **semi_private** (`CGHS_SEMI_PRIVATE_WARD.xlsx`, source row 1497): description “Exploration of abdominal Haematoma (after laparotomy/ LSCS)”, speciality “Obstetrics And Gynaecology Procedure”, raw rate cell `24750.00`
- **private** (`CGHS_PRIVATE_WARD.xlsx`, source row 1497): description “Exploration of abdominal Haematoma (after laparotomy/ LSCS)”, speciality “Obstetrics And Gynaecology Procedure”, raw rate cell `25987.5.00`

Conclusion: the General and Private rate cells contain malformed decimal text
(`23512.5.00` / `25987.5.00`) while Semi-Private is the plain number 24750.00.
The catalogue preserves these cells verbatim as non-numeric (UI rate 0 for those
wards) and never invents a corrected rate. The procedure workbook carries numeric
rates for OG014 in all three wards, but it is a distinct Railway eligibility source
and must not overwrite the official main catalogue. Any correction requires an
official-workbook change by the data owner.
