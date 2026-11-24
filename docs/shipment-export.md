# Shipment exporteren — JSON-map

Op de [TE]-pagina van een bestaande shipment (FitOn **P890**) staat naast
**Back / Message** de knop **Shipment exporteren**. Die zet alles van de pagina
als één JSON-object op het klembord (en kan het als `.json` downloaden).
Dit document beschrijft dat object, zodat een ander portaal het kan inlezen.

- Formaal schema (JSON Schema 2020-12): [`shipment-export.schema.json`](shipment-export.schema.json)
- Herkennen: `"format": "fiton-shipment-export"` en `"version": 1`. Verandert
  de opbouw ooit op een manier die een lezer breekt, dan gaat `version` omhoog.
- De waarden zijn wat **nu op het scherm** staat, ook wat nog niet met
  *Apply Changes* is opgeslagen.

## Opbouw

```
{
  format, version, exportedAt, source,
  booking     { ... }   de booking (schip, reis, havens, carrier, master B/L)
  shipment    { ... }   de shipment (klant, partijen, house B/L, documenten)
  containers  [ { ..., cargo { ... } } ]   de container op de pagina met lading
  reports     { "Costs": [...], "Revenues": [...], "History": [...], ... }
  fields      { "P890_VESSEL_SEQ": { label, kind, value, text }, ... }
}
```

`booking`, `shipment` en `containers` zijn de nette sleutels: gebruik die.
`reports` en `fields` zijn alles wat er verder op de pagina staat, ruw.

## Waardetypes

| Type | Voorbeeld | Betekenis |
|---|---|---|
| tekst | `"FL3020W19"` | Leeg of `-` in FitOn wordt `null`. |
| getal | `23625`, `-22` | Gewicht in kg, volume in cbm, temperatuur in °C. |
| datum | `"2026-12-16"`, `"2026-12-03T14:30"` | FitOn toont `16-12-2026`; hier ISO, met tijd waar het veld een tijd heeft. Lokale tijd (NL), zonder tijdzone. |
| boolean | `true` / `false` | Vinkjes en Y/N-velden. |
| `code` | `{ "code": "SAILCONF", "text": "Sailing Confirmed" }` | Vaste FitOn-code met tekst (status). |
| `select` | `{ "value": "287", "code": "FOB", "text": "FOB - Free on board" }` | Keuzelijst. `value` = FitOn-id, `code` = het deel vóór " - " (of `null`), `text` = zoals getoond. |
| `lov` | `{ "seq": "76080", "text": "KUHNDOR" }` | Popup-lijst (relatie, adres, schip). `seq` = FitOn-id, `text` = de code (KUHNDOR, CONSNIJ) of naam (schip). |
| `port` | `{ "seq": "765301", "text": "Haikou (CNHAK)", "name": "Haikou", "unlocode": "CNHAK" }` | Haven, met UN/LOCODE. |

Een veld dat leeg is, staat er wel in, met `null`. Een portaal kan dus op elke
sleutel rekenen.

## booking

| JSON-sleutel | Type | FitOn-veld | Label op P890 |
|---|---|---|---|
| `booking.bookingNo` | string | `P890_FILE_NO` | Booking |
| `booking.fileSeq` | string | `P890_FILE_SEQ` |  |
| `booking.status` | object (code) | `P890_STATUS` | Status |
| `booking.bookPeriod` | string | `P890_BOOKPERIOD` | Book Period |
| `booking.vessel` | object (lov) | `P890_VESSEL_SEQ` | Vessel |
| `booking.voyageNr` | string | `P890_VOYAGE_NR` | Voyage Nr |
| `booking.pol` | object (port) | `P890_LOAD_PORT_SEQ` | POL |
| `booking.pod` | object (port) | `P890_DISCHARGE_PORT_SEQ` | POD |
| `booking.pot` | object (port) | `P890_TRANSHIPMENT_PORT_SEQ` | POT |
| `booking.etaSchedule` | object (select) | `P890_SCHEDULE_SEQ` | ETA |
| `booking.eta` | string | `P890_ETA` | ETA |
| `booking.etdSchedule` | object (select) | `P890_PORT_SCHEDULE_SEQ` | ETD |
| `booking.etd` | string | `P890_ETD` | ETD |
| `booking.bookedEta` | string | `P890_BOOKED_ETA` | Booked ETA |
| `booking.bookedEtd` | string | `P890_BOOKED_ETD` | Booked ETD |
| `booking.agentNominatedCargo` | boolean | `P890_AGENT_NOMINAT_CARGO_FLAG` | Agent Nominated Cargo |
| `booking.agent` | object (lov) | `P890_AGENT_RELATION_SEQ` | Agent |
| `booking.agentContact` | object (select) | `P890_AGENT_CONTACT_SEQ` | Contact |
| `booking.mblIncoterm` | object (select) | `P890_INCOTERM_SEQ` | MBL Incoterm |
| `booking.freightTerms` | string | `P890_PREPAID_COLLECT_FLAG` | Prepaid |
| `booking.incotermPlace` | string | `P890_INCOTERM_CITY` | Incoterm Place |
| `booking.contractor` | object (lov) | `P890_CONTRACT_RELATION_SEQ` | Contractor |
| `booking.carrier` | object (lov) | `P890_CARRIER_RELATION_SEQ` | Carrier |
| `booking.purchaseQuotation` | object (select) | `P890_QUOTATION_SEQ` | Purchase Quotation |
| `booking.shippingAgent` | object (lov) | `P890_SHIP_AG_RELATION_SEQ` | Shipping Agent |
| `booking.shippingAgentContact` | object (select) | `P890_SHIP_AG_CONTACT_SEQ` | Contact |
| `booking.dischargeTerminal` | object (lov) | `P890_TERMINAL_ADDRESS_SEQ` | Discharge Terminal |
| `booking.masterBl.number` | string | `P890_MASTER_BL` | Master BL |
| `booking.masterBl.weightKg` | number | `P890_MASTER_BL_WEIGHT_KG` | Weight |
| `booking.masterBl.volumeCbm` | number | `P890_MASTER_BL_CBM` | Volume |
| `booking.masterBl.copy` | boolean | `P890_MASTER_BL_COPY_FLAG` | Master BL (copy) |
| `booking.masterBl.copyDate` | string | `P890_MASTER_BL_COPY_DATE` | New |
| `booking.masterBl.original` | boolean | `P890_MASTER_BL_ORIG_FLAG` | (orig) |
| `booking.masterBl.originalDate` | string | `P890_MASTER_BL_ORIG_DATE` | New |
| `booking.invoiceAgent.copy` | boolean | `P890_INVOICE_AGENT_COPY_FLAG` | Invoice Agent (copy) |
| `booking.invoiceAgent.copyDate` | string | `P890_INVOICE_AGENT_COPY_DATE` | New |
| `booking.totals.weightKg` | number | `P890_BOOKING_TOT_WEIGHT` |  |
| `booking.totals.volumeCbm` | number | `P890_BOOKING_TOT_CBM` |  |
| `booking.remark` | string | `P890_REMARK` | Remark |

## shipment

| JSON-sleutel | Type | FitOn-veld | Label op P890 |
|---|---|---|---|
| `shipment.shipmentNo` | string | `P890_BOOKING_NO` | Shipment |
| `shipment.bookingSeq` | string | `P890_BOOKING_SEQ` |  |
| `shipment.status` | object (code) | `P890_STATUS_1` | Status |
| `shipment.placeOfReceipt` | object (port) | `P890_LOAD_PORT_SEQ_1` | Place of Receipt |
| `shipment.placeOfDelivery` | object (port) | `P890_DISCHARGE_PORT_SEQ_1` | Place of Delivery |
| `shipment.client` | object (lov) | `P890_CLIENT_RELATION_SEQ` | Client |
| `shipment.clientReference` | string | `P890_CLIENT_REFERENCE` | Client Reference |
| `shipment.clientContact` | object (select) | `P890_CLIENT_CONTACT_SEQ` | Contact |
| `shipment.clientBlocked` | boolean | `P890_CLIENT_BLOCKED_FLAG` |  |
| `shipment.incoterm` | object (select) | `P890_INCOTERM_SEQ_1` | Incoterm |
| `shipment.incotermCity` | string | `P890_INCOTERM_CITY_1` | Incoterm City |
| `shipment.salesQuotation` | object (select) | `P890_QUOTATION_SEQ_1` | Sales Quotation |
| `shipment.serviceLevel` | object (select) | `P890_SERVICE_LEVEL_SEQ` | Service Level |
| `shipment.scenario` | object (select) | `P890_SCENARIO_SEQ` | Scenario |
| `shipment.shipper` | string | `P890_SHIPPER` | Shipper |
| `shipment.productReadyDate` | string | `P890_PRODUCT_READY_DATE` | Product Ready Date |
| `shipment.consignee` | object (lov) | `P890_CONSIGNEE_RELATION_SEQ` | Consignee |
| `shipment.consigneeReference` | string | `P890_CONSIGNEE_REFERENCE` | Consignee Reference |
| `shipment.notify1` | object (lov) | `P890_NOTIFY_1_RELATION_SEQ` | 1st Notify |
| `shipment.notify1Contact` | object (select) | `P890_NOTIFY_1_CONTACT_SEQ` | Contact |
| `shipment.notify2` | object (lov) | `P890_NOTIFY_2_RELATION_SEQ` | 2nd Notify |
| `shipment.notify2Contact` | object (select) | `P890_NOTIFY_2_CONTACT_SEQ` | Contact |
| `shipment.handledBy` | object (select) | `P890_HANDLED_USER` | Handled By |
| `shipment.handoverToFinance` | boolean | `P890_HANDOVER_FINANCE_FLAG` | Handover to Finance Department |
| `shipment.department` | object (select) | `P890_DEPARTMENT_SEQ` | Department |
| `shipment.houseBl.number` | string | `P890_HOUSE_BL` | House BL |
| `shipment.houseBl.copy` | boolean | `P890_HOUSE_BL_COPY_FLAG` | HOUSE_BL (copy) |
| `shipment.houseBl.copyDate` | string | `P890_HOUSE_BL_COPY_DATE` | New |
| `shipment.houseBl.original` | boolean | `P890_HOUSE_BL_ORIG_FLAG` | (orig) |
| `shipment.houseBl.originalDate` | string | `P890_HOUSE_BL_ORIG_DATE` | New |
| `shipment.documents.commercialInvoice.copy` | boolean | `P890_COMMERCIAL_INV_COPY_FLAG` | COMMERCIAL_INV (copy) |
| `shipment.documents.commercialInvoice.copyDate` | string | `P890_COMMERCIAL_INV_COPY_DATE` | New |
| `shipment.documents.commercialInvoice.original` | boolean | `P890_COMMERCIAL_INV_ORIG_FLAG` | (orig) |
| `shipment.documents.commercialInvoice.originalDate` | string | `P890_COMMERCIAL_INV_ORIG_DATE` | New |
| `shipment.documents.packingList.copy` | boolean | `P890_PACKING_LIST_COPY_FLAG` | PACKING_LIST (copy) |
| `shipment.documents.packingList.copyDate` | string | `P890_PACKING_LIST_COPY_DATE` | New |
| `shipment.documents.packingList.original` | boolean | `P890_PACKING_LIST_ORIG_FLAG` | (orig) |
| `shipment.documents.packingList.originalDate` | string | `P890_PACKING_LIST_ORIG_DATE` | New |
| `shipment.documents.formA.copy` | boolean | `P890_FORM_A_COPY_FLAG` | FORM_A (copy) |
| `shipment.documents.formA.copyDate` | string | `P890_FORM_A_COPY_DATE` | New |
| `shipment.documents.formA.original` | boolean | `P890_FORM_A_ORIG_FLAG` | (orig) |
| `shipment.documents.formA.originalDate` | string | `P890_FORM_A_ORIG_DATE` | New |
| `shipment.documents.certificateOfOrigin.copy` | boolean | `P890_COO_COPY_FLAG` | COO (copy) |
| `shipment.documents.certificateOfOrigin.copyDate` | string | `P890_COO_COPY_DATE` | New |
| `shipment.documents.certificateOfOrigin.original` | boolean | `P890_COO_ORIG_FLAG` | (orig) |
| `shipment.documents.certificateOfOrigin.originalDate` | string | `P890_COO_ORIG_DATE` | New |
| `shipment.documents.other.copy` | boolean | `P890_OTHER_COPY_FLAG` | OTHER (copy) |
| `shipment.documents.other.copyDate` | string | `P890_OTHER_COPY_DATE` | New |
| `shipment.documents.other.original` | boolean | `P890_OTHER_ORIG_FLAG` | (orig) |
| `shipment.documents.other.originalDate` | string | `P890_OTHER_ORIG_DATE` | New |
| `shipment.documents.other.description` | string | `P890_OTHER` | Other |
| `shipment.financials.revenues` | number | `P890_REVENUES` | Revenues |
| `shipment.financials.expectedCosts` | number | `P890_EXPECTED_COSTS` | Expected Costs |
| `shipment.financials.profitLoss` | number | `P890_PROFIT_LOSS` | Profit Loss |
| `shipment.remark` | string | `P890_REMARK_1` | Remark |

## containers[]

De [TE]-pagina toont één container; `containers` heeft dan één element. Een
nieuwe shipment zonder container geeft `[]`.

| JSON-sleutel | Type | FitOn-veld | Label op P890 |
|---|---|---|---|
| `containers[].containerSeq` | string | `P890_CONTAINER_SEQ` |  |
| `containers[].containerNr` | string | `P890_CONTAINER_NR` | Container Nr |
| `containers[].containerType` | object (select) | `P890_CONTAINER_TYPE_SEQ` | Container Type |
| `containers[].reefer` | boolean | `P890_REEFER_FLAG` |  |
| `containers[].temperatureC` | number | `P890_TEMPERATURE_C` | Temperature |
| `containers[].ventilation` | string | `P890_VENTILATION` | Ventilation |
| `containers[].drainHoles` | string | `P890_DRAIN_HOLES` | Drain Holes |
| `containers[].foodGrade` | boolean | `P890_FOOD_GRADE_FLAG` | Food Grade |
| `containers[].carrierSealNr` | string | `P890_CARRIER_SEAL_NR` | Carrier Seal Nr |
| `containers[].shipperSealNr` | string | `P890_SHIPPER_SEAL_NR` | Shipper Seal Nr |
| `containers[].customsDocumentNr` | string | `P890_CUSTOMS_DOCUMENT_NR` | Customs Document Nr |
| `containers[].customsBlocked` | boolean | `P890_CUSTOMS_BLOCKED_FLAG` |  |
| `containers[].dischargeDate` | string | `P890_DISCHARGE_DATE` | Discharge Date |
| `containers[].emptyPickupDate` | string | `P890_DEPOT_LOADING_DATE` | Empty Pickup Date |
| `containers[].fullGateInDate` | string | `P890_FULL_GATE_IN_DATE` | Full Gate In Date |
| `containers[].releaseNr` | string | `P890_RELEASE_NR` | Release Nr |
| `containers[].releaseValidUntil` | string | `P890_RELEASE_VALID_UNTIL` | Release Valid Until |
| `containers[].checkpoint` | object (lov) | `P890_CHECKPOINT_ADDRESS_SEQ` | Checkpoint |
| `containers[].checkpointDateTime` | string | `P890_CHECKPOINT_DATE` | Checkpoint Date/Time |
| `containers[].unload` | object (lov) | `P890_UNLOADING_ADDRESS_SEQ` | Unload |
| `containers[].unloadReference` | string | `P890_UNLOADING_REFERENCE` | Unload Reference |
| `containers[].unloadDateTime` | string | `P890_UNLOADING_DATE` | Unload Date/Time |
| `containers[].depot` | object (lov) | `P890_DEPOT_ADDRESS_SEQ` | Depot |
| `containers[].depotReference` | string | `P890_DEPOT_REFERENCE` | Depot Reference |
| `containers[].transportOrderSeq` | string | `P890_TRANSPORT_ORDER_SEQ` |  |
| `containers[].cargo.bookingLineSeq` | string | `P890_BOOKING_LINE_SEQ` |  |
| `containers[].cargo.itemNr` | string | `P890_ITEM_NO` | Item Nr |
| `containers[].cargo.dangerousGoods` | boolean | `P890_DANGEROUS_GOODS_FLAG` | Dangerous Goods |
| `containers[].cargo.unCode` | string | `P890_UN_CODE` | UN Code |
| `containers[].cargo.class` | string | `P890_CLASS` | Class |
| `containers[].cargo.packingGroup` | string | `P890_PACKING_GROUP` | Packing Group |
| `containers[].cargo.grossWeightKg` | number | `P890_WEIGHT_KG` | Weight |
| `containers[].cargo.nettWeightKg` | number | `P890_NETT_WEIGHT_KG` | Nett Weight |
| `containers[].cargo.volumeCbm` | number | `P890_VOLUME_CBM` | Volume |
| `containers[].cargo.marksAndNumbers` | string | `P890_MARKS_AND_NUMBERS` | Marks and Numbers |
| `containers[].cargo.goodsDescription` | string | `P890_GOODS_DESCRIPTION` | Goods Description |
| `containers[].cargo.customsArticle` | object (lov) | `P890_CUSTOMS_ARTICLE_SEQ` | Customs Article |
| `containers[].cargo.countryOfOrigin` | object (select) | `P890_ORIGIN_COUNTRY_SEQ` | Country of Origin |
| `containers[].cargo.product` | object (select) | `P890_GRP_PRODUCT_SEQ` | Product |
| `containers[].cargo.packages[]` | array | `P890_NUMBER_OF_PACKAGES_1..5`, `P890_PACKAGE_PACKAGE_SEQ_1..5` | Number of Packages + Package |

Elk element van `cargo.packages` is `{ "line": 1, "count": 5250, "type": { select } }`;
alleen ingevulde regels (1 t/m 5) staan erin.

## reports

Elke rapporttabel op de pagina, onder de titel van de regio zonder
"(Shipment …)": `Costs`, `Revenues`, `History`, `Booking Profit/Loss`, …
Een regio zonder gegevens staat er als `[]`.

- Een rij is `{ "kolomkop": "celtekst" }`, tekst zoals FitOn hem toont
  (bedragen dus als `"370.00"`, datums als `"24-11-2026 15:37"`).
- Een *control break* (Creditor bij Costs, Debtor bij Revenues) staat op elke
  rij als `"group"`, bijvoorbeeld `"Creditor : OOCLROT"`.
- Totaalregels (`Report Total`, `Sum :`) worden weggelaten.
- De kolommen hangen af van de rapportinstellingen van de gebruiker in FitOn;
  lees ze op naam, niet op positie.

## fields

Alle P890-items, op item-id, zoals het scherm ze heeft: `label`, `kind`
(`lov`, `select`, `radio`, `checkbox`, `date`, `display`, `text`, `hidden`),
`value` (de opgeslagen waarde) en waar dat verschilt `text` (wat je ziet).
Bedoeld voor velden die (nog) geen nette sleutel hebben; de waarden zijn ruw
(datums als `16-12-2026`).

## Voorbeeld

Shipment 1002003055 (verkort: `fields` en `reports` ingekort). Hoe een kostenregel eruitziet:
`{ "Ledger": "…", "Description": "…", "Amount": "370.00", "group": "Creditor : OOCLROT" }`.

```json
{
  "format": "fiton-shipment-export",
  "version": 1,
  "exportedAt": "2026-11-24T18:14:45.261Z",
  "source": {
    "system": "FitOn",
    "page": "P890",
    "extension": "9.71.0"
  },
  "booking": {
    "bookingNo": "1001003071",
    "fileSeq": "167363",
    "status": {
      "code": "SAILCONF",
      "text": "Sailing Confirmed"
    },
    "bookPeriod": "122026",
    "vessel": {
      "seq": "52117",
      "text": "CMA CGM TROCADERO"
    },
    "voyageNr": "FL3020W19",
    "pol": {
      "seq": "765301",
      "text": "Haikou (CNHAK)",
      "name": "Haikou",
      "unlocode": "CNHAK"
    },
    "pod": {
      "seq": "794146",
      "text": "Rotterdam (NLRTM)",
      "name": "Rotterdam",
      "unlocode": "NLRTM"
    },
    "pot": null,
    "etaSchedule": {
      "value": "111359",
      "code": null,
      "text": "16-12-2026"
    },
    "eta": "2026-12-16",
    "etdSchedule": {
      "value": "181428",
      "code": null,
      "text": "26-10-2026"
    },
    "etd": "2026-10-26",
    "bookedEta": "2026-12-14",
    "bookedEtd": "2026-10-26",
    "agentNominatedCargo": false,
    "agent": null,
    "agentContact": null,
    "mblIncoterm": {
      "value": "287",
      "code": "FOB",
      "text": "FOB - Free on board"
    },
    "freightTerms": null,
    "incotermPlace": "HAIKOU",
    "contractor": {
      "seq": "66471",
      "text": "OOCLROT"
    },
    "carrier": {
      "seq": "66471",
      "text": "OOCLROT"
    },
    "purchaseQuotation": null,
    "shippingAgent": {
      "seq": "66471",
      "text": "OOCLROT"
    },
    "shippingAgentContact": null,
    "dischargeTerminal": null,
    "masterBl": {
      "number": "OOLU2341371390",
      "weightKg": 23625,
      "volumeCbm": 47,
      "copy": false,
      "copyDate": null,
      "original": false,
      "originalDate": null
    },
    "invoiceAgent": {
      "copy": false,
      "copyDate": null
    },
    "totals": {
      "weightKg": 23625,
      "volumeCbm": 47
    },
    "remark": null
  },
  "shipment": {
    "shipmentNo": "1002003055",
    "bookingSeq": "170569",
    "status": {
      "code": "SAILCONF",
      "text": "Sailing Confirmed"
    },
    "placeOfReceipt": {
      "seq": "765470",
      "text": "Qinglan (CNQLN)",
      "name": "Qinglan",
      "unlocode": "CNQLN"
    },
    "placeOfDelivery": {
      "seq": "794146",
      "text": "Rotterdam (NLRTM)",
      "name": "Rotterdam",
      "unlocode": "NLRTM"
    },
    "client": {
      "seq": "76080",
      "text": "KUHNDOR"
    },
    "clientReference": "426386",
    "clientContact": null,
    "clientBlocked": false,
    "incoterm": {
      "value": "287",
      "code": "FOB",
      "text": "FOB - Free on board"
    },
    "incotermCity": "HAIKOU",
    "salesQuotation": null,
    "serviceLevel": null,
    "scenario": null,
    "shipper": "HAINAN QINFU FOODS CO.,LTD",
    "productReadyDate": null,
    "consignee": {
      "seq": "76080",
      "text": "KUHNDOR"
    },
    "consigneeReference": "16002732",
    "notify1": {
      "seq": "76080",
      "text": "CORYRHO"
    },
    "notify1Contact": null,
    "notify2": null,
    "notify2Contact": null,
    "handledBy": {
      "value": "AVANLENT",
      "code": null,
      "text": "Aiden van Lent (Cory Brothers B.V.)"
    },
    "handoverToFinance": false,
    "department": {
      "value": "284",
      "code": null,
      "text": "Cory Brothers B.V. (NLC)"
    },
    "houseBl": {
      "number": "OOLU2341371390",
      "copy": false,
      "copyDate": null,
      "original": false,
      "originalDate": null
    },
    "documents": {
      "commercialInvoice": {
        "copy": false,
        "copyDate": null,
        "original": false,
        "originalDate": null
      },
      "packingList": {
        "copy": false,
        "copyDate": null,
        "original": false,
        "originalDate": null
      },
      "formA": {
        "copy": false,
        "copyDate": null,
        "original": false,
        "originalDate": null
      },
      "certificateOfOrigin": {
        "copy": false,
        "copyDate": null,
        "original": false,
        "originalDate": null
      },
      "other": {
        "copy": false,
        "copyDate": null,
        "original": false,
        "originalDate": null,
        "description": null
      }
    },
    "financials": {
      "revenues": 0,
      "expectedCosts": 0,
      "profitLoss": 0
    },
    "remark": null
  },
  "containers": [
    {
      "containerSeq": "333013",
      "containerNr": "FBIU5917747",
      "containerType": {
        "value": "533",
        "code": "40HC RF",
        "text": "40HC RF - 40 FT HIGH CUBE REEFER CONTAINER"
      },
      "reefer": true,
      "temperatureC": -22,
      "ventilation": "Closed",
      "drainHoles": null,
      "foodGrade": false,
      "carrierSealNr": null,
      "shipperSealNr": "OOLLJH6175",
      "customsDocumentNr": "OOLU2341371390",
      "customsBlocked": null,
      "dischargeDate": null,
      "emptyPickupDate": "2026-10-17",
      "fullGateInDate": "2026-10-22",
      "releaseNr": null,
      "releaseValidUntil": null,
      "checkpoint": null,
      "checkpointDateTime": null,
      "unload": {
        "seq": "61878",
        "text": "CONSNIJ"
      },
      "unloadReference": "16002732",
      "unloadDateTime": "2026-12-03T14:30",
      "depot": {
        "seq": "38781",
        "text": "ZIE DELIVERY ORDER"
      },
      "depotReference": "ZIE DELIVERY ORDER",
      "transportOrderSeq": null,
      "cargo": {
        "bookingLineSeq": "358798",
        "itemNr": null,
        "dangerousGoods": false,
        "unCode": null,
        "class": null,
        "packingGroup": null,
        "grossWeightKg": 23625,
        "nettWeightKg": 21000,
        "volumeCbm": 47,
        "marksAndNumbers": "N/M",
        "goodsDescription": "FROZEN TILAPIA (OREOCHROMIS NILOTICUS) GUTTED AND SCALED, 20% GLAZING, IWP",
        "customsArticle": null,
        "countryOfOrigin": {
          "value": "8462",
          "code": "CN",
          "text": "CN - China"
        },
        "product": null,
        "packages": [
          {
            "line": 1,
            "count": 5250,
            "type": {
              "value": "762",
              "code": "CT",
              "text": "CT - Cartons"
            }
          }
        ]
      }
    }
  ],
  "reports": {
    "History": [
      {
        "Date/Time": "24-11-2026 15:37",
        "By": "Aiden van Lent (Cory Brothers B.V.)",
        "Status": "Sailing Confirmed"
      }
    ],
    "Revenues": [],
    "Costs": []
  },
  "fields": {
    "P890_VESSEL_SEQ": {
      "label": "Vessel",
      "kind": "lov",
      "value": "52117",
      "text": "CMA CGM TROCADERO"
    },
    "P890_ETA": {
      "label": "ETA",
      "kind": "date",
      "value": "16-12-2026"
    },
    "...": "(alle overige P890-velden)"
  }
}
```
