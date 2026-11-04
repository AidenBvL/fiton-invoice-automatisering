/* What Gemini is asked when a shipment is read in ("Shipment inlezen", P605).
   ---------------------------------------------------------------------------
   Two tasks, both run by the service worker through ui/gemini.js:

   READ         the shipping documents themselves - bill of lading, health
                certificate, commercial invoice, packing list, certificate of
                origin - in one go, as JSON in the schema below.
   vesselTask   what the documents do not say: the vessel's IMO number, call
                sign and flag, and when it sails from the port of loading and
                arrives at the port of discharge (and at which terminal). Gemini
                looks this up with Google Search and names its sources; the
                review screen shows them, and nothing found this way is used
                without being seen first.

   Loaded before ui/gemini.js, which picks these up as FitonShipmentTasks. */

(function (root) {
  'use strict';

  const READ_PROMPT = [
    'You read the shipping documents of ONE import sea shipment handled by Cory Brothers B.V. (Rhoon, the Netherlands),',
    'a freight forwarder. The PDF(s) may hold a bill of lading, a health certificate (veterinary / animal health',
    'certificate), a commercial invoice, a packing list, a certificate of origin and other papers. Return the shipment',
    'data as JSON in the given schema.',
    '',
    'Rules:',
    '- Only report what is printed. Use null for anything that is not on the documents. Never guess.',
    '- The bill of lading wins for vessel, voyage, ports, carrier, B/L number, parties and container data.',
    '  The packing list wins for package count, gross weight, net weight and volume when they differ.',
    '- "vessel.name" without the voyage. "vessel.voyage" exactly as printed (e.g. 0FAO9W1MA/042W).',
    '- Ports: the name as printed, and its UN/LOCODE when you are sure of it (Rotterdam = NLRTM, Qingdao = CNTAO,',
    '  Antwerp = BEANR, Hamburg = DEHAM, Shanghai = CNSHA, Ningbo = CNNGB).',
    '- "carrier" is the shipping line that issued the bill of lading (look at the logo and "signed for the carrier"),',
    '  which can differ from the line that owns the vessel. "carrier.scac" is that line\'s SCAC code when you know it',
    '  (CMA CGM = CMDU, COSCO = COSU, MSC = MEDU, Maersk = MAEU, Hapag-Lloyd = HLCU, ONE = ONEY, Evergreen = EGLV).',
    '- "billOfLading.number" exactly as printed, without a SCAC prefix unless one is printed as part of the number.',
    '- "shippedOnBoardDate": the "shipped on board" / "laden on board" date on the bill of lading, as YYYY-MM-DD.',
    '- All dates as YYYY-MM-DD. Weights in kg, volume in cubic metres, temperature in degrees Celsius.',
    '- One entry in "containers" per container. "isoType" is the container type as printed (e.g. 40RH, 45R1, 40HC,',
    '  22G1). "sealHealthCertificate" is the seal number printed on the health certificate for that container;',
    '  "sealBillOfLading" the one on the bill of lading. "ventilation" is OPEN or CLOSED when printed.',
    '- "orderReference": the buyer\'s order / purchase order / S/O or P/O number (not the invoice number).',
    '- "goods.description": the plain goods description, without marks, weights or container numbers.',
    '  "goods.hsCode" as printed (digits only). "goods.countryOfOrigin" as an ISO 3166 alpha-2 code.',
    '- "placeOfDestination": the cold store or warehouse the goods go to, as named on the health certificate',
    '  ("place of destination", box I.12), with its approval / registration number.',
    '- "freightTerms" is PREPAID or COLLECT when printed. "incoterm.code" is the three-letter code (CFR, FOB, ...).'
  ].join('\n');

  const nullable = (type, extra) => Object.assign({ type, nullable: true }, extra || {});
  const party = { type: 'OBJECT', nullable: true, properties: { name: nullable('STRING'), address: nullable('STRING') } };
  const port = { type: 'OBJECT', nullable: true, properties: { name: nullable('STRING'), unlocode: nullable('STRING') } };

  const READ_SCHEMA = {
    type: 'OBJECT',
    properties: {
      documentsFound: { type: 'ARRAY', items: { type: 'STRING' } },
      vessel: { type: 'OBJECT', nullable: true, properties: { name: nullable('STRING'), voyage: nullable('STRING') } },
      carrier: { type: 'OBJECT', nullable: true, properties: { name: nullable('STRING'), scac: nullable('STRING') } },
      billOfLading: { type: 'OBJECT', nullable: true, properties: { number: nullable('STRING'), houseNumber: nullable('STRING') } },
      portOfLoading: port,
      portOfDischarge: port,
      placeOfReceipt: port,
      placeOfDelivery: port,
      transhipmentPort: port,
      shippedOnBoardDate: nullable('STRING'),
      shipper: party,
      consignee: party,
      notifyParty: party,
      orderReference: nullable('STRING'),
      commercialInvoiceNumber: nullable('STRING'),
      incoterm: { type: 'OBJECT', nullable: true, properties: { code: nullable('STRING'), place: nullable('STRING') } },
      freightTerms: nullable('STRING', { enum: ['PREPAID', 'COLLECT'] }),
      containers: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            number: nullable('STRING'),
            isoType: nullable('STRING'),
            sealHealthCertificate: nullable('STRING'),
            sealBillOfLading: nullable('STRING'),
            temperatureC: nullable('NUMBER'),
            ventilation: nullable('STRING', { enum: ['OPEN', 'CLOSED'] }),
            packages: nullable('NUMBER'),
            packageType: nullable('STRING'),
            grossWeightKg: nullable('NUMBER'),
            netWeightKg: nullable('NUMBER'),
            volumeCbm: nullable('NUMBER')
          }
        }
      },
      totals: {
        type: 'OBJECT', nullable: true,
        properties: {
          packages: nullable('NUMBER'), packageType: nullable('STRING'),
          grossWeightKg: nullable('NUMBER'), netWeightKg: nullable('NUMBER'), volumeCbm: nullable('NUMBER')
        }
      },
      goods: {
        type: 'OBJECT', nullable: true,
        properties: {
          description: nullable('STRING'), hsCode: nullable('STRING'),
          countryOfOrigin: nullable('STRING'), marks: nullable('STRING'), dangerousGoods: nullable('BOOLEAN')
        }
      },
      placeOfDestination: {
        type: 'OBJECT', nullable: true,
        properties: { name: nullable('STRING'), address: nullable('STRING'), approvalNumber: nullable('STRING') }
      },
      healthCertificateNumber: nullable('STRING')
    },
    required: ['containers']
  };

  /* query: { vessel, voyage, carrier, pol, pod, shippedOnBoard, today } */
  function vesselTask(q) {
    const line = (label, v) => (v ? `- ${label}: ${v}` : '');
    const prompt = [
      'Look up this container vessel and its voyage with Google Search. Today is ' + (q.today || new Date().toISOString().slice(0, 10)) + '.',
      '',
      line('Vessel', q.vessel),
      line('Voyage', q.voyage),
      line('Carrier (issued the bill of lading)', q.carrier),
      line('Port of loading', q.pol),
      line('Port of discharge', q.pod),
      line('Shipped on board at the port of loading', q.shippedOnBoard),
      '',
      'Find:',
      '1. The vessel\'s IMO number (7 digits), call sign, MMSI and flag state (ISO 3166 alpha-2), from a vessel',
      '   register or vessel tracking site (MarineTraffic, VesselFinder, the carrier\'s vessel page, ...).',
      '2. This voyage\'s departure from the port of loading: the actual departure if it has sailed, else the estimate.',
      '3. Its estimated (or actual) arrival at the port of discharge, and the terminal where it is scheduled to',
      '   discharge there (in Rotterdam e.g. Euromax, ECT Delta, APM Terminals Maasvlakte II, Rotterdam World Gateway).',
      '   Use the carrier\'s schedule, the port authority\'s vessel list or a terminal\'s vessel schedule.',
      '',
      'Only report what a source states. Use null for anything you could not find - never estimate from transit times.',
      'Answer with ONLY a JSON object, no other text, in this shape:',
      '{"imo": string|null, "callSign": string|null, "mmsi": string|null, "flag": string|null,',
      ' "vesselType": string|null, "operator": string|null,',
      ' "departure": {"date": "YYYY-MM-DD"|null, "actual": boolean|null, "source": string|null},',
      ' "arrival": {"date": "YYYY-MM-DD"|null, "actual": boolean|null, "terminal": string|null, "source": string|null},',
      ' "notes": string|null}'
    ].filter(l => l !== '').join('\n');
    return { prompt, search: true, kind: 'search' };
  }

  /* Text a person copied from a vessel page (MarineTraffic, VesselFinder, a
     carrier's schedule) and pasted into the review: no search needed, so it
     works on a key without billing. query: { vessel, voyage, pol, pod } */
  function pasteTask(q) {
    const prompt = [
      'The document text above was copied by a person from a web page about a ship: a vessel tracking site or a',
      'shipping line\'s schedule. Extract the ship\'s data as JSON in the given schema.',
      '',
      `The shipment concerns vessel ${q.vessel || '(unknown)'}${q.voyage ? ', voyage ' + q.voyage : ''}`
        + `${q.pol ? ', loaded in ' + q.pol : ''}${q.pod ? ', discharging in ' + q.pod : ''}.`,
      '',
      'Rules:',
      '- Only report what the text states. null for anything it does not state. Never guess or calculate.',
      '- "vesselName" as the text names the ship, so it can be checked against the shipment.',
      '- "imo" 7 digits, "mmsi" 9 digits, "callSign" as printed, "flag" as an ISO 3166 alpha-2 code.',
      '- "eta": the estimated or actual arrival at the port of discharge named above, as YYYY-MM-DD. If the text only',
      '  gives an ETA for another port (the next port, a different destination), use null and put that port in',
      '  "etaPort".',
      '- "terminal": the terminal or berth at the port of discharge, when stated.',
      '- "destination" as the text gives it.'
    ].join('\n');
    const s = nullable('STRING');
    return {
      prompt, kind: 'invoice',
      schema: { type: 'OBJECT', properties: { vesselName: s, imo: s, mmsi: s, callSign: s, flag: s, eta: s, etaPort: s,
        etd: s, terminal: s, destination: s } }
    };
  }

  /* The same reading done by hand: the person uploads the PDF(s) to the Gemini
     app (or Copilot) with this question and pastes the answer back into the
     reader. No API request, no time limit - a backup for big scans. The schema
     is written out as an example, since a chat has no schema setting. */
  function example(schema) {
    if (!schema) return null;
    if (schema.type === 'OBJECT') {
      const o = {};
      Object.entries(schema.properties || {}).forEach(([k, v]) => { o[k] = example(v); });
      return o;
    }
    if (schema.type === 'ARRAY') return [example(schema.items)];
    return { STRING: 'text or null', NUMBER: 'number or null', BOOLEAN: 'true, false or null' }[schema.type] || null;
  }
  function manualPrompt() {
    return [
      READ_PROMPT.replace('Return the shipment\ndata as JSON in the given schema.', 'Return the shipment data as JSON.')
        .replace('as JSON in the given schema.', 'as JSON.'),
      '',
      'Answer with ONLY one JSON object in exactly this shape, nothing before or after it. Use null where the',
      'example says "or null" and the documents do not say it; numbers as plain numbers (12345.6), not text.',
      'One object in "containers" per container.',
      '',
      JSON.stringify(example(READ_SCHEMA), null, 1)
    ].join('\n');
  }

  root.FitonShipmentTasks = { READ: { prompt: READ_PROMPT, schema: READ_SCHEMA, kind: 'document' }, vesselTask, pasteTask, manualPrompt };
})(typeof self !== 'undefined' ? self : this);
