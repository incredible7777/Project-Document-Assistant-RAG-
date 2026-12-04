import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(path.resolve(__dirname, '../backend/package.json'));

const PDFDocument = require('pdfkit');
const { createCanvas } = require('@napi-rs/canvas');

const SAMPLE_DIR = path.resolve(__dirname, '../sample_data');
const PDF_DIR = path.join(SAMPLE_DIR, 'pdfs');
const REPLACE_DIR = path.join(SAMPLE_DIR, 'replacements');

fs.mkdirSync(PDF_DIR, { recursive: true });
fs.mkdirSync(REPLACE_DIR, { recursive: true });

function createTextPdf(filePath, title, subtitle, sections) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    sections.forEach((section, idx) => {
      if (idx > 0 && section.newPage) {
        doc.addPage();
      }
      if (idx === 0) {
        doc.font('Helvetica-Bold').fontSize(16).fillColor('#0f172a').text(title);
        doc.moveDown(0.3);
        doc.font('Helvetica').fontSize(10).fillColor('#475569').text(subtitle);
        doc.moveTo(50, doc.y + 4).lineTo(545, doc.y + 4).strokeColor('#cbd5e1').stroke();
        doc.moveDown(0.8);
      }

      if (section.heading) {
        doc.font('Helvetica-Bold').fontSize(12).fillColor('#1e293b').text(section.heading);
        doc.moveDown(0.3);
      }

      if (section.paragraphs) {
        for (const p of section.paragraphs) {
          doc.font('Helvetica').fontSize(10.5).fillColor('#0f172a').text(p, {
            align: 'left',
            lineGap: 3,
          });
          doc.moveDown(0.45);
        }
      }

      if (section.table) {
        drawTable(doc, section.table.headers, section.table.rows, section.table.colWidths);
        doc.moveDown(0.7);
      }
    });

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}

function drawTable(doc, headers, rows, colWidths) {
  const startX = 50;
  let y = doc.y + 4;
  const rowHeight = 24;

  const drawRow = (cells, isHeader) => {
    if (y + rowHeight > 770) {
      doc.addPage();
      y = 50;
    }
    let x = startX;
    cells.forEach((cell, i) => {
      const w = colWidths[i];
      doc
        .rect(x, y, w, rowHeight)
        .fillAndStroke(isHeader ? '#e2e8f0' : '#ffffff', '#94a3b8');
      doc
        .font(isHeader ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8.5)
        .fillColor('#0f172a')
        .text(String(cell), x + 5, y + 7, { width: w - 10, height: rowHeight - 8 });
      x += w;
    });
    y += rowHeight;
  };

  drawRow(headers, true);
  for (const row of rows) {
    drawRow(row, false);
  }
  doc.y = y + 6;
}

function createScannedImagePdf(filePath, headerLine, bodyLines) {
  return new Promise((resolve, reject) => {
    const canvas = createCanvas(1240, 1754);
    const ctx = canvas.getContext('2d');

    // Slightly off-white paper look so it looks like a real scan
    ctx.fillStyle = '#faf9f5';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle border & stamp
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.strokeRect(70, 70, 1100, 1610);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(headerLine, 110, 150);

    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(110, 175);
    ctx.lineTo(1130, 175);
    ctx.stroke();

    ctx.font = '26px sans-serif';
    let y = 240;
    for (const line of bodyLines) {
      if (line.startsWith('## ')) {
        ctx.font = 'bold 28px sans-serif';
        ctx.fillText(line.slice(3), 110, y);
        ctx.font = '26px sans-serif';
        y += 50;
      } else if (line === '') {
        y += 28;
      } else {
        ctx.fillText(line, 110, y);
        y += 44;
      }
    }

    // Stamp box
    ctx.strokeStyle = '#1d4ed8';
    ctx.lineWidth = 3;
    ctx.strokeRect(820, 1430, 300, 120);
    ctx.fillStyle = '#1d4ed8';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('VERIFIED SITE COPY', 850, 1485);
    ctx.font = '18px sans-serif';
    ctx.fillText('RODIC FIELD QA/QC', 865, 1520);

    const pngBuffer = canvas.toBuffer('image/png');

    // Embed ONLY the PNG image into the PDF — zero text layer!
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);
    doc.image(pngBuffer, 0, 0, { width: 595.28, height: 841.89 });
    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}

const documentsManifest = [
  // 1. Contract Conditions (GCC) - 4 pages
  {
    doc_code: 'GCC-2025',
    title: 'General Conditions of Contract (NH-48 Six-Laning)',
    doc_type: 'contract_conditions',
    authority_rank: 3,
    issue_date: '2025-01-10',
    effective_date: '2025-01-15',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '01_Contract_Conditions_GCC.pdf',
    sections: [
      {
        heading: 'Clause 1.1 Definitions and Interpretation',
        paragraphs: [
          '1.1.1 "Employer" means the National Highways Authority Project Implementation Unit for the NH-48 Six-Laning Corridor spanning Packages PKG-1, PKG-2, and PKG-3.',
          '1.1.2 "Engineer" means the Authority Engineer appointed by Rodic Consultants Pvt. Ltd. to supervise execution, inspect RFIs, and certify Interim Payment Certificates.',
          'Clause 4.12.3 Extension of Time Notice: If the Contractor considers itself entitled to an Extension of Time due to unforeseeable physical obstructions or utility delays, the Contractor shall submit a formal notice to the Engineer within 28 days of the event first occurring, failing which the claim shall be time-barred.',
        ],
      },
      {
        newPage: true,
        heading: 'Clause 8.7 Delay Damages & Clause 10.2 Taking Over',
        paragraphs: [
          'Clause 8.7 Liquidated Damages: If the Contractor fails to achieve scheduled milestone completion dates, the Contractor shall pay delay damages at 0.05% of the Contract Price per day of delay, subject to an aggregate cap of 10% of the Accepted Contract Amount.',
          'Clause 10.2 Taking-Over Certificate: The Engineer shall issue the Taking-Over Certificate within 28 days of receiving the Contractor application once all pavement layers up to Bituminous Concrete (BC) pass riding quality and friction criteria.',
        ],
      },
      {
        newPage: true,
        heading: 'Clause 13.3 Variation Procedure',
        paragraphs: [
          'Clause 13.3 Variation Procedure: If the Engineer requests a proposal prior to instructing a Variation, the Contractor shall respond in writing as soon as practicable, either by giving reasons why it cannot comply or by submitting: (a) a description of the proposed work to be performed and a programme for its execution, (b) the Contractor proposal for any necessary modifications to the programme and to the Time for Completion, and (c) the Contractor proposal for evaluation of the Variation including rate analysis based on MoRTH Standard Data Book.',
          'Clause 13.5 Daywork Schedule: Work of a minor or incidental nature executed on a daywork basis shall be recorded daily on signed vouchers counter-signed by the Site Engineer within 24 hours.',
        ],
      },
      {
        newPage: true,
        heading: 'Clause 14.1 Retention Money & Clause 15.2 Termination',
        paragraphs: [
          'Clause 14.1 Retention Money: From each Interim Payment Certificate (IPC), the Employer shall deduct Retention Money equal to 10% of the certified work value until the accumulated retention reaches 5% of the Accepted Contract Amount. Half of the Retention Money shall be released upon issue of the Taking-Over Certificate.',
          'Clause 15.2 Termination for Contractor Default: The Employer may terminate the Contract upon 14 days written notice if the Contractor abandons the Works, fails to comply with a Notice to Correct within 21 days, or subcontracts the whole of the Works without consent.',
        ],
      },
    ],
  },

  // 2. Technical Specifications - 4 pages
  {
    doc_code: 'TECH-SPEC',
    title: 'Technical Specifications (MoRTH Highway Standards)',
    doc_type: 'technical_spec',
    authority_rank: 3,
    issue_date: '2025-01-12',
    effective_date: '2025-01-15',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '02_Technical_Specifications_MORTH.pdf',
    sections: [
      {
        heading: 'Section 300: Earthwork, Embankment and Subgrade',
        paragraphs: [
          'Clause 305.2 Embankment Compaction: Embankment material shall be spread in uniform horizontal layers not exceeding 200 mm compacted thickness and compacted to at least 95% of Maximum Dry Density (MDD) determined per IS 2720 (Part 8).',
          'Clause 305.3 Subgrade Requirements: The top 500 mm of the formation forming the Subgrade shall have a minimum soaked CBR of 8% and shall be compacted to at least 97% of MDD. No Granular Sub-Base (GSB) work may commence until Subgrade RFI is approved.',
        ],
      },
      {
        newPage: true,
        heading: 'Section 400: Sub-Bases and Bases (GSB & WMM)',
        paragraphs: [
          'Clause 401.4 Granular Sub-Base (GSB): GSB Grading-V crushed aggregate shall have Liquid Limit not exceeding 25%, Plasticity Index not exceeding 6%, and Aggregate Impact Value (AIV) maximum 40%. Compacted thickness shall be 200 mm at 98% MDD.',
          'Clause 406.3 Wet Mix Macadam (WMM): WMM shall be mixed in a pugmill plant at Optimum Moisture Content (OMC) and laid via paver finisher in layers not exceeding 200 mm. The compacted dry density of WMM shall be not less than 98% of the Maximum Dry Density (MDD) determined in the laboratory.',
        ],
      },
      {
        newPage: true,
        heading: 'Section 500: Bituminous Courses (DBM & BC)',
        paragraphs: [
          'Clause 504.2 Dense Bituminous Macadam (DBM) Binder: The binder for DBM Grading-2 (total thickness 110 mm) shall be Viscosity Grade Paving Bitumen VG-30 conforming to IS 73. Bitumen content shall be minimum 4.5% by weight of total mix.',
          'Clause 507.3 Bituminous Concrete (BC) Laying Temperature: BC Grading-2 (50 mm wearing course) shall be transported in covered tippers and laid at a minimum mix temperature of 120 degrees Celsius behind the paver screed. Rolling shall commence immediately with tandem vibratory rollers.',
        ],
      },
      {
        newPage: true,
        heading: 'Section 600: Concrete Pavement & Curing',
        paragraphs: [
          'Clause 602.1 Curing of Cement Concrete Structures: Exposed surfaces of structural concrete and PQC slabs shall be kept continuously wet using wet hessian burlap or curing compound for at least 14 days after casting. Heavy construction traffic is prohibited for 28 days.',
          'Clause 602.9 Joint Sealing: Contraction and expansion joints shall be saw-cut within 6 to 12 hours of concrete placement and sealed with polysulphide sealant meeting IS 12118.',
        ],
      },
    ],
  },

  // 3. Quality Control Manual with Multi-Row Tables - 2 pages
  {
    doc_code: 'QA-MANUAL',
    title: 'Project Quality Assurance & Testing Manual',
    doc_type: 'quality_manual',
    authority_rank: 3,
    issue_date: '2025-01-15',
    effective_date: '2025-01-15',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '03_Quality_Control_Manual.pdf',
    sections: [
      {
        heading: 'Table 1: Mandatory Quality Control Test Frequencies per Road Layer',
        paragraphs: [
          'All contractors across PKG-1, PKG-2, and PKG-3 must execute field and laboratory tests at the minimum frequencies prescribed in Table 1 before raising an RFI.',
        ],
        table: {
          headers: ['Layer', 'Primary Test', 'Test Frequency', 'Acceptance Criteria', 'Standard'],
          colWidths: [80, 125, 115, 105, 70],
          rows: [
            ['Embankment', 'Field Density (Sand Repl.)', '1 set per 3000 sqm', '>= 95% MDD', 'IS 2720-28'],
            ['Subgrade', 'Field Density & Soaked CBR', '1 set per 2000 sqm', '>= 97% MDD; CBR >= 8%', 'IS 2720-16'],
            ['GSB', 'Gradation & Atterberg Limits', '1 test per 400 cum', 'LL <= 25%; PI <= 6%', 'MoRTH 401'],
            ['WMM', 'Density & Aggregate Impact', '1 test per 1000 sqm', '>= 98% MDD; AIV <= 30%', 'IS 2386-4'],
            ['DBM', 'Binder Content & Marshall', '1 test per 400 MT', 'Binder >= 4.5%; Stability >= 9 kN', 'ASTM D6927'],
            ['BC', 'Core Density & Thickness', '1 core per 250 sqm', 'Density >= 98% Lab; 50 mm', 'MoRTH 507'],
          ],
        },
      },
      {
        newPage: true,
        heading: 'Table 2: Pavement Layer Surface Tolerance & Roughness Limits',
        paragraphs: [
          'Maximum permissible undulation under a 3-meter straight edge and riding quality IRI targets are defined below.',
        ],
        table: {
          headers: ['Layer', 'Level Tolerance', 'Max 3m Straight Edge Gap', 'Compacted Thickness', 'Target IRI'],
          colWidths: [90, 95, 115, 105, 90],
          rows: [
            ['Subgrade', '+/- 20 mm', '15 mm', '500 mm', 'N/A'],
            ['GSB', '+/- 10 mm', '12 mm', '200 mm', 'N/A'],
            ['WMM', '+/- 10 mm', '8 mm', '250 mm', 'N/A'],
            ['DBM', '+/- 6 mm', '6 mm', '110 mm', '<= 2.8 m/km'],
            ['BC', '+/- 4 mm', '4 mm', '50 mm', '<= 1.8 m/km'],
          ],
        },
      },
    ],
  },

  // 4-9: Six Circulars (each amending a named clause from a given effective_date)
  {
    doc_code: 'CIR-01',
    title: 'Circular 01: Amendment to GCC Clause 4.12.3 (EOT Notice Window)',
    doc_type: 'circular',
    authority_rank: 3,
    issue_date: '2025-03-25',
    effective_date: '2025-04-01',
    package_scope: 'all',
    amends_doc_code: 'GCC-2025',
    amends_clause: '4.12.3',
    filename: '04_Circular_01_Amends_GCC_4.12.3.pdf',
    sections: [
      {
        heading: 'Official Circular CIR-01 (Effective 01 April 2025)',
        paragraphs: [
          'Subject: Amendment to Clause 4.12.3 of General Conditions of Contract (GCC-2025).',
          'In partial modification of GCC Clause 4.12.3, the mandatory notice period for submitting an Extension of Time (EOT) claim is hereby reduced from 28 days to 14 days from the date the delay event first occurs. Additionally, the Contractor must upload supporting site hindrance photographs in the portal along with the 14-day notice.',
          'All other terms of Clause 4.12 remain unchanged.',
        ],
      },
    ],
  },
  {
    doc_code: 'CIR-02',
    title: 'Circular 02: Amendment to Tech Spec Clause 406.3 (WMM Compaction)',
    doc_type: 'circular',
    authority_rank: 3,
    issue_date: '2025-05-10',
    effective_date: '2025-05-15',
    package_scope: 'all',
    amends_doc_code: 'TECH-SPEC',
    amends_clause: '406.3',
    filename: '05_Circular_02_Amends_TechSpec_406.3.pdf',
    sections: [
      {
        heading: 'Official Circular CIR-02 (Effective 15 May 2025)',
        paragraphs: [
          'Subject: Amendment to Clause 406.3 of Technical Specifications (TECH-SPEC) — Wet Mix Macadam Compaction.',
          'Due to heavy commercial axle loading observed on NH-48, Technical Specification Clause 406.3 is amended as follows: The minimum compacted dry density of Wet Mix Macadam (WMM) is increased from 98% of MDD to 99% of Maximum Dry Density (MDD).',
          'Engineers shall reject any WMM RFI showing field compaction below 99% MDD after 15 May 2025.',
        ],
      },
    ],
  },
  {
    doc_code: 'CIR-03',
    title: 'Circular 03: Amendment to Tech Spec Clause 504.2 (DBM Binder Grade)',
    doc_type: 'circular',
    authority_rank: 3,
    issue_date: '2025-06-05',
    effective_date: '2025-06-10',
    package_scope: 'all',
    amends_doc_code: 'TECH-SPEC',
    amends_clause: '504.2',
    filename: '06_Circular_03_Amends_TechSpec_504.2.pdf',
    sections: [
      {
        heading: 'Official Circular CIR-03 (Effective 10 June 2025)',
        paragraphs: [
          'Subject: Amendment to Clause 504.2 of Technical Specifications (TECH-SPEC) — DBM Bitumen Grade.',
          'Clause 504.2 is hereby amended to replace Viscosity Grade VG-30 bitumen with Polymer Modified Bitumen PMB-40 conforming to IRC:SP:53 for all Dense Bituminous Macadam (DBM) courses across the project corridor.',
          'Minimum binder content remains 4.5% by weight of total mix, with mandatory elastic recovery >= 70%.',
        ],
      },
    ],
  },
  {
    doc_code: 'CIR-04',
    title: 'Circular 04: Amendment to GCC Clause 14.1 (Retention Money)',
    doc_type: 'circular',
    authority_rank: 3,
    issue_date: '2025-06-25',
    effective_date: '2025-07-01',
    package_scope: 'all',
    amends_doc_code: 'GCC-2025',
    amends_clause: '14.1',
    filename: '07_Circular_04_Amends_GCC_14.1.pdf',
    sections: [
      {
        heading: 'Official Circular CIR-04 (Effective 01 July 2025)',
        paragraphs: [
          'Subject: Amendment to Clause 14.1 of GCC-2025 — Retention Money Deduction Rate.',
          'To ease contractor working-capital liquidity, GCC Clause 14.1 is amended: Retention Money deduction per Interim Payment Certificate (IPC) is reduced from 10% to 5% of certified value, up to an aggregate ceiling of 5% of Accepted Contract Amount. Contractors may substitute cash retention with an unconditional Bank Guarantee.',
        ],
      },
    ],
  },
  {
    doc_code: 'CIR-05',
    title: 'Circular 05: Amendment to Tech Spec Clause 507.3 (BC Laying Temp)',
    doc_type: 'circular',
    authority_rank: 3,
    issue_date: '2025-07-25',
    effective_date: '2025-08-01',
    package_scope: 'all',
    amends_doc_code: 'TECH-SPEC',
    amends_clause: '507.3',
    filename: '08_Circular_05_Amends_TechSpec_507.3.pdf',
    sections: [
      {
        heading: 'Official Circular CIR-05 (Effective 01 August 2025)',
        paragraphs: [
          'Subject: Amendment to Clause 507.3 of Technical Specifications (TECH-SPEC) — Bituminous Concrete Temperature.',
          'Clause 507.3 is amended: Bituminous Concrete (BC) minimum laying temperature behind the paver screed is raised from 120 degrees Celsius to 135 degrees Celsius. Any batch arriving below 135 degrees Celsius at the paver hopper shall be rejected at site.',
        ],
      },
    ],
  },
  {
    doc_code: 'CIR-06',
    title: 'Circular 06: Amendment to GCC Clause 8.7 (Liquidated Damages Cap)',
    doc_type: 'circular',
    authority_rank: 3,
    issue_date: '2025-08-25',
    effective_date: '2025-09-01',
    package_scope: 'all',
    amends_doc_code: 'GCC-2025',
    amends_clause: '8.7',
    filename: '09_Circular_06_Amends_GCC_8.7.pdf',
    sections: [
      {
        heading: 'Official Circular CIR-06 (Effective 01 September 2025)',
        paragraphs: [
          'Subject: Amendment to Clause 8.7 of GCC-2025 — Liquidated Damages Cap.',
          'Clause 8.7 is amended so that the maximum aggregate cap on Liquidated Damages is reduced from 10% to 7.5% of the Accepted Contract Amount. The daily rate remains 0.05% per day of milestone delay.',
        ],
      },
    ],
  },

  // 10-17: Eight sets of Minutes of Meetings (some tagged to specific packages!)
  {
    doc_code: 'MOM-01',
    title: 'Minutes of Meeting 01: Project Kickoff & Survey Control',
    doc_type: 'minutes',
    authority_rank: 1,
    issue_date: '2025-01-20',
    effective_date: '2025-01-20',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '10_MOM_01_Kickoff_All.pdf',
    sections: [
      {
        heading: 'Kickoff Review Meeting — All Packages (20 Jan 2025)',
        paragraphs: [
          'Item 1.1: Total Benchmark Stations (TBM) shall be established every 250 meters along the Right of Way before clearing and grubbing commences.',
          'Item 1.2: All RFIs shall be raised 24 hours prior to requested inspection time.',
        ],
      },
    ],
  },
  {
    doc_code: 'MOM-02-PKG1',
    title: 'Minutes of Meeting 02: PKG-1 Utility Shifting & HT Line Clearance',
    doc_type: 'minutes',
    authority_rank: 1,
    issue_date: '2025-02-14',
    effective_date: '2025-02-14',
    package_scope: 'PKG-1',
    amends_doc_code: null,
    amends_clause: null,
    filename: '11_MOM_02_PKG1_UtilityShifting.pdf',
    sections: [
      {
        heading: 'Package 1 Coordination Meeting (PKG-1 Restricted)',
        paragraphs: [
          'Item 2.1 (PKG-1 Only): The 132 kV overhead transmission line crossing at Chainage 04+400 in PKG-1 shall be elevated by 4.5 meters by State DISCOM prior to 30 March 2025.',
          'Item 2.2 (PKG-1 Only): Emergency water pipeline diversion at Km 07+150 is assigned to M/s Apex Utilities under provisional sum item PS-12.',
        ],
      },
    ],
  },
  {
    doc_code: 'MOM-03-PKG1',
    title: 'Minutes of Meeting 03: PKG-1 Major Bridge Elastomeric Bearings',
    doc_type: 'minutes',
    authority_rank: 1,
    issue_date: '2025-03-08',
    effective_date: '2025-03-08',
    package_scope: 'PKG-1',
    amends_doc_code: null,
    amends_clause: null,
    filename: '12_MOM_03_PKG1_BridgeBearing.pdf',
    sections: [
      {
        heading: 'Package 1 Bridge Review (PKG-1 Restricted)',
        paragraphs: [
          'Item 3.1 (PKG-1 Only): For the Major Bridge at Ch. 11+800 in PKG-1, POT-PTFE bearings supplied by Sanfield India shall undergo 100% proof-load testing up to 1.5x design vertical load at IIT Roorkee.',
          'Item 3.2 (PKG-1 Only): Pedestal concrete grade M40 shall achieve 7-day cube strength >= 32 MPa before bearing placement.',
        ],
      },
    ],
  },
  {
    doc_code: 'MOM-04-PKG2',
    title: 'Minutes of Meeting 04: PKG-2 Basalt Quarry #4 & Crusher Approval',
    doc_type: 'minutes',
    authority_rank: 1,
    issue_date: '2025-03-18',
    effective_date: '2025-03-18',
    package_scope: 'PKG-2',
    amends_doc_code: null,
    amends_clause: null,
    filename: '13_MOM_04_PKG2_QuarryApproval.pdf',
    sections: [
      {
        heading: 'Package 2 Material Source Meeting (PKG-2 Restricted)',
        paragraphs: [
          'Item 4.1 (PKG-2 Only): Basalt Quarry #4 located at Village Kheda (lead 18 km) is exclusively approved for PKG-2 aggregates with Los Angeles Abrasion value 19% and Water Absorption 0.9%.',
          'Item 4.2 (PKG-2 Only): Extra haulage compensation for PKG-2 Quarry #4 is fixed at INR 14.50 per MT-km beyond the base 10 km free lead.',
        ],
      },
    ],
  },
  {
    doc_code: 'MOM-05-PKG2',
    title: 'Minutes of Meeting 05: PKG-2 Stormwater Box Drain Redesign',
    doc_type: 'minutes',
    authority_rank: 1,
    issue_date: '2025-04-12',
    effective_date: '2025-04-12',
    package_scope: 'PKG-2',
    amends_doc_code: null,
    amends_clause: null,
    filename: '14_MOM_05_PKG2_DrainageRedesign.pdf',
    sections: [
      {
        heading: 'Package 2 Drainage Review (PKG-2 Restricted)',
        paragraphs: [
          'Item 5.1 (PKG-2 Only): Between Ch. 24+100 and Ch. 26+500 in PKG-2, trapezoidal lined drains are replaced with precast RCC Box Drains of internal dimension 1.5m x 1.5m.',
          'Item 5.2 (PKG-2 Only): M25 precast drain segments require steam curing for 18 hours before demoulding.',
        ],
      },
    ],
  },
  {
    doc_code: 'MOM-06',
    title: 'Minutes of Meeting 06: Monsoon Preparedness & Slope Protection',
    doc_type: 'minutes',
    authority_rank: 1,
    issue_date: '2025-05-25',
    effective_date: '2025-05-25',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '15_MOM_06_All_MonsoonSafety.pdf',
    sections: [
      {
        heading: 'Monsoon Action Plan — All Packages',
        paragraphs: [
          'Item 6.1: All exposed embankment side slopes exceeding 3 meters height shall receive turfing and stone pitching before 15 June 2025.',
          'Item 6.2: Subgrade surfaces left unpaved during monsoon must be sealed with a prime coat of SS-1 bitumen emulsion at 0.70 kg/sqm.',
        ],
      },
    ],
  },
  {
    doc_code: 'MOM-07-PKG3',
    title: 'Minutes of Meeting 07: PKG-3 Railway Over Bridge (ROB) CRS Clearance',
    doc_type: 'minutes',
    authority_rank: 1,
    issue_date: '2025-06-14',
    effective_date: '2025-06-14',
    package_scope: 'PKG-3',
    amends_doc_code: null,
    amends_clause: null,
    filename: '16_MOM_07_PKG3_ROB_Clearance.pdf',
    sections: [
      {
        heading: 'Package 3 ROB Coordination (PKG-3 Restricted)',
        paragraphs: [
          'Item 7.1 (PKG-3 Only): Composite steel girders for the PKG-3 ROB at Ch. 44+600 shall be launched strictly during the 4-hour Railway Traffic Mega-Block sanctioned for Sundays 01:00 to 05:00 IST.',
          'Item 7.2 (PKG-3 Only): Ultrasonic Flaw Detection (UFD) of all shop-welded tension flanges is mandatory prior to dispatch.',
        ],
      },
    ],
  },
  {
    doc_code: 'MOM-08',
    title: 'Minutes of Meeting 08: Monthly Progress & Laboratory Audit',
    doc_type: 'minutes',
    authority_rank: 1,
    issue_date: '2025-07-18',
    effective_date: '2025-07-18',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '17_MOM_08_All_MonthlyReview.pdf',
    sections: [
      {
        heading: 'Monthly QA/QC Review — All Packages',
        paragraphs: [
          'Item 8.1: Batching plant printouts and bitumen weighbridge slips must be attached digitally to every DBM and BC RFI.',
          'Item 8.2: Third-party random cores shall be tested at CRRI New Delhi once per 5 km of completed BC wearing course.',
        ],
      },
    ],
  },

  // 18-19: Two Scanned Image-Only PDFs (zero text layer -> triggers OCR!)
  {
    doc_code: 'SCAN-01',
    title: 'Scanned Site Order 01: Box Culvert Concrete & Curing Directive',
    doc_type: 'field_order',
    authority_rank: 2,
    issue_date: '2025-04-04',
    effective_date: '2025-04-04',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '18_Scanned_Site_Order_01_Culvert.pdf',
    scanned: true,
    scanHeader: 'SITE INSTRUCTION NO. 01 (SCANNED FIELD MEMO)',
    scanLines: [
      'Project: NH-48 Six-Laning Corridor (All Packages)',
      'Date: 04 April 2025 | Ref: RODIC/SITE/CULV/2025-01',
      '',
      '## Box Culvert Concrete Grade & Backfill Rule',
      '1. Box Culvert at Chainage 14+200 (2x3m double cell) shall use',
      '   Minimum Concrete Grade M30 with Sulphate Resistant Cement.',
      '2. Minimum cementitious content shall be 360 kg per cubic meter',
      '   with maximum water-cement ratio of 0.42.',
      '3. Filter media backfill behind culvert wing walls must use',
      '   600 mm thick well-graded crushed stone wrapped in geotextile.',
      '4. Backfill compaction within 1.5m of culvert walls shall only',
      '   be done using hand-guided plate compactors to prevent',
      '   structural overstressing.',
    ],
  },
  {
    doc_code: 'SCAN-02',
    title: 'Scanned Lab Directive 02: Nuclear Density Gauge Calibration',
    doc_type: 'field_order',
    authority_rank: 2,
    issue_date: '2025-05-02',
    effective_date: '2025-05-02',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '19_Scanned_Lab_Calibration_Cert.pdf',
    scanned: true,
    scanHeader: 'FIELD LAB DIRECTIVE NO. 02 (SCANNED COPY)',
    scanLines: [
      'Project: NH-48 Six-Laning Corridor (All Packages)',
      'Date: 02 May 2025 | Ref: RODIC/LAB/NDG/2025-02',
      '',
      '## Nuclear Density Gauge (NDG) Calibration Policy',
      '1. Every Troxler 3440 Nuclear Density Gauge deployed on site',
      '   must undergo standard block calibration every 90 days.',
      '2. A mandatory Sand Replacement cross-check test per IS 2720',
      '   Part 28 must be performed once every 10th NDG reading.',
      '3. If NDG density deviates by more than 1.5 percent from the',
      '   Sand Replacement value, the gauge shall be withdrawn from',
      '   service immediately until recalibrated.',
    ],
  },

  // 20-21: Same-rank non-amending disagreement pair (Variant D)
  {
    doc_code: 'FO-SUB-A',
    title: 'Field Order A: Subgrade Soaked CBR Standard Procedure',
    doc_type: 'field_order',
    authority_rank: 2,
    issue_date: '2025-03-10',
    effective_date: '2025-03-10',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '20_Field_Order_A_Subgrade_Soaking.pdf',
    sections: [
      {
        heading: 'Field Order FO-SUB-A: Subgrade CBR Soaking Duration',
        paragraphs: [
          'Clause SG-CBR-1: All Subgrade borrow area soil samples for California Bearing Ratio (CBR) evaluation shall undergo a standard soaking period of 4 days (96 hours) under surcharge load prior to penetration testing.',
          'This order applies to routine highway formation testing per IS 2720 (Part 16).',
        ],
      },
    ],
  },
  {
    doc_code: 'FO-SUB-B',
    title: 'Field Order B: High-Water-Table Subgrade CBR Soaking Directive',
    doc_type: 'field_order',
    authority_rank: 2,
    issue_date: '2025-05-20',
    effective_date: '2025-05-20',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '21_Field_Order_B_Subgrade_Soaking.pdf',
    sections: [
      {
        heading: 'Field Order FO-SUB-B: Extended Subgrade CBR Soaking Duration',
        paragraphs: [
          'Clause SG-CBR-1: All Subgrade borrow area soil samples for California Bearing Ratio (CBR) evaluation shall undergo an extended soaking period of 7 days (168 hours) under surcharge load prior to penetration testing due to flood-plain saturation.',
          'Note: Issued independently by Regional Geotechnical Cell without formal amendment reference to FO-SUB-A.',
        ],
      },
    ],
  },

  // 22-25: Supporting Project Manuals (to reach 25 PDFs)
  {
    doc_code: 'SAFETY-SOP',
    title: 'Workzone Traffic Safety & Night Barricading Manual',
    doc_type: 'other',
    authority_rank: 1,
    issue_date: '2025-01-22',
    effective_date: '2025-01-22',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '22_Safety_Manual_Workzone.pdf',
    sections: [
      {
        heading: 'Workzone Diversion & Night Illumination Standards',
        paragraphs: [
          'Section S-4.1: Taper length for lane closure on 100 km/h highway sections shall be minimum 150 meters, demarcated with New Jersey concrete barriers and solar blinkers every 10 meters.',
          'Section S-4.2: Minimum night-time illumination across active excavation zones shall be 50 lux measured at ground level.',
        ],
      },
    ],
  },
  {
    doc_code: 'EMP-2025',
    title: 'Environmental Management Plan (EMP) & Dust Control',
    doc_type: 'other',
    authority_rank: 1,
    issue_date: '2025-01-25',
    effective_date: '2025-01-25',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '23_Environmental_Compliance_EMP.pdf',
    sections: [
      {
        heading: 'Air Quality, Water Sprinkling & Noise Thresholds',
        paragraphs: [
          'Section E-2.1: Unpaved haul roads and active earthwork stretches shall be sprinkled with water tankers at least 3 times per shift during dry weather.',
          'Section E-2.2: Ambient noise near schools and hospitals shall not exceed 55 dB(A) during daytime and 45 dB(A) during nighttime.',
        ],
      },
    ],
  },
  {
    doc_code: 'PAVE-DESIGN',
    title: 'Flexible Pavement Design Summary Report (IRC:37-2018)',
    doc_type: 'other',
    authority_rank: 1,
    issue_date: '2025-01-18',
    effective_date: '2025-01-18',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '24_Pavement_Design_Report_Summary.pdf',
    sections: [
      {
        heading: 'Design Traffic & Crust Composition',
        paragraphs: [
          'Design Traffic: 150 Million Standard Axles (MSA) over a 20-year design life for 6-lane divided carriageway.',
          'Approved Pavement Crust: Subgrade 500 mm (CBR >= 8%), GSB 200 mm, WMM 250 mm, DBM 110 mm, and BC 50 mm (Total Crust above Subgrade = 610 mm).',
        ],
      },
    ],
  },
  {
    doc_code: 'BILL-SOP',
    title: 'Interim Payment Certificate (IPC) & Measurement Book SOP',
    doc_type: 'other',
    authority_rank: 1,
    issue_date: '2025-02-01',
    effective_date: '2025-02-01',
    package_scope: 'all',
    amends_doc_code: null,
    amends_clause: null,
    filename: '25_Billing_Measurement_SOP.pdf',
    sections: [
      {
        heading: 'IPC Verification & Progress Certification',
        paragraphs: [
          'Section B-1.1: No item of road pavement work shall be included in a monthly Interim Payment Certificate (IPC) unless backed by an Approved RFI signed by the Authority Engineer.',
          'Section B-1.2: Engineers must verify joint cross-section levels and bitumen reconciliation statements before forwarding IPCs to Head Office.',
        ],
      },
    ],
  },
];

// Replacement PDF for testing Requirement 2 (Replace Document)
const replacementDoc = {
  doc_code: 'CIR-01',
  title: 'Circular 01 (Corrected): Amendment to GCC Clause 4.12.3 (EOT Notice Window)',
  doc_type: 'circular',
  authority_rank: 3,
  issue_date: '2025-04-02',
  effective_date: '2025-04-01',
  package_scope: 'all',
  amends_doc_code: 'GCC-2025',
  amends_clause: '4.12.3',
  filename: '04_Circular_01_Amends_GCC_4.12.3_CORRECTED.pdf',
  sections: [
    {
      heading: 'Corrected Circular CIR-01 Rev.1 (Effective 01 April 2025)',
      paragraphs: [
        'Subject: Corrected Amendment to Clause 4.12.3 of GCC-2025.',
        'Corrigendum: Superseding the earlier draft of CIR-01, the mandatory Extension of Time (EOT) notice window under GCC Clause 4.12.3 is hereby fixed at 21 days (not 14 days) from the occurrence of the delay event.',
        'Supporting site hindrance logs must still accompany the 21-day notice.',
      ],
    },
  ],
};

// 28 Evaluation questions for scripts/runEval.js (Requirement 8)
const evalQuestions = [
  { id: 'Q01', question: 'What does clause 13.3 say?', expected_doc_code: 'GCC-2025', expected_page: 3, expected_answer_contains: ['Variation', 'MoRTH Standard Data Book'], role: 'engineer', packages: ['PKG-1'], category: 'variant_a_exact_clause' },
  { id: 'Q02', question: 'What is the notice period for Extension of Time under Clause 4.12.3?', expected_doc_code: 'CIR-01', expected_page: 1, expected_answer_contains: ['14 days'], role: 'engineer', packages: ['PKG-1'], category: 'amendment_latest_rule' },
  { id: 'Q03', question: 'What was the Extension of Time notice period under Clause 4.12.3 as on 2025-03-01?', expected_doc_code: 'GCC-2025', expected_page: 1, expected_answer_contains: ['28 days'], as_on_date: '2025-03-01', role: 'engineer', packages: ['PKG-1'], category: 'variant_c_as_on' },
  { id: 'Q04', question: 'What is the required compaction MDD percentage for Wet Mix Macadam (WMM) under Clause 406.3?', expected_doc_code: 'CIR-02', expected_page: 1, expected_answer_contains: ['99%'], role: 'engineer', packages: ['PKG-1'], category: 'amendment_latest_rule' },
  { id: 'Q05', question: 'Which bitumen binder grade is required for DBM under Clause 504.2?', expected_doc_code: 'CIR-03', expected_page: 1, expected_answer_contains: ['PMB-40'], role: 'engineer', packages: ['PKG-1'], category: 'amendment_latest_rule' },
  { id: 'Q06', question: 'What percentage of Retention Money is deducted from each IPC under Clause 14.1?', expected_doc_code: 'CIR-04', expected_page: 1, expected_answer_contains: ['5%'], role: 'engineer', packages: ['PKG-1'], category: 'amendment_latest_rule' },
  { id: 'Q07', question: 'What is the minimum laying temperature behind the paver screed for Bituminous Concrete under Clause 507.3?', expected_doc_code: 'CIR-05', expected_page: 1, expected_answer_contains: ['135'], role: 'engineer', packages: ['PKG-1'], category: 'amendment_latest_rule' },
  { id: 'Q08', question: 'What is the maximum aggregate cap on Liquidated Damages under Clause 8.7?', expected_doc_code: 'CIR-06', expected_page: 1, expected_answer_contains: ['7.5%'], role: 'engineer', packages: ['PKG-1'], category: 'amendment_latest_rule' },
  { id: 'Q09', question: 'From the Quality Control Manual table, what is the test frequency and acceptance criteria for DBM?', expected_doc_code: 'QA-MANUAL', expected_page: 1, expected_answer_contains: ['400 MT', '9 kN'], role: 'engineer', packages: ['PKG-1'], category: 'variant_b_table' },
  { id: 'Q10', question: 'From Table 1, what is the test frequency for Subgrade?', expected_doc_code: 'QA-MANUAL', expected_page: 1, expected_answer_contains: ['2000 sqm'], role: 'engineer', packages: ['PKG-1'], category: 'variant_b_table' },
  { id: 'Q11', question: 'What is the maximum permissible 3m straight edge gap and target IRI for BC in Table 2?', expected_doc_code: 'QA-MANUAL', expected_page: 2, expected_answer_contains: ['4 mm', '1.8'], role: 'engineer', packages: ['PKG-1'], category: 'variant_b_table' },
  { id: 'Q12', question: 'What concrete grade and minimum cementitious content is specified for the Box Culvert at Chainage 14+200?', expected_doc_code: 'SCAN-01', expected_page: 1, expected_answer_contains: ['M30', '360'], role: 'engineer', packages: ['PKG-1'], category: 'ocr_scanned' },
  { id: 'Q13', question: 'How often must a Nuclear Density Gauge be calibrated and cross-checked with Sand Replacement?', expected_doc_code: 'SCAN-02', expected_page: 1, expected_answer_contains: ['90 days', '10th'], role: 'engineer', packages: ['PKG-1'], category: 'ocr_scanned' },
  { id: 'Q14', question: 'Which quarry is approved for PKG-2 and what is the extra haulage rate?', expected_doc_code: 'MOM-04-PKG2', expected_page: 1, expected_answer_contains: ['Quarry #4', '14.50'], role: 'engineer', packages: ['PKG-2'], category: 'rbac_allowed' },
  { id: 'Q15', question: 'Which quarry is approved for PKG-2 and what is the extra haulage rate?', expected_doc_code: null, expected_page: null, expect_not_found: true, role: 'engineer', packages: ['PKG-1'], category: 'rbac_denied' },
  { id: 'Q16', question: 'What is the Railway Traffic Mega-Block timing for launching steel girders in PKG-3 ROB?', expected_doc_code: 'MOM-07-PKG3', expected_page: 1, expected_answer_contains: ['01:00', '05:00'], role: 'head_office', packages: [], category: 'rbac_head_office' },
  { id: 'Q17', question: 'What is the Railway Traffic Mega-Block timing for PKG-3 ROB?', expected_doc_code: null, expected_page: null, expect_not_found: true, role: 'engineer', packages: ['PKG-1'], category: 'rbac_denied' },
  { id: 'Q18', question: 'How many days must Subgrade CBR samples be soaked before penetration testing?', expected_doc_code: 'FO-SUB-A', expected_page: 1, expected_answer_contains: ['4 days', '7 days'], role: 'engineer', packages: ['PKG-1'], category: 'variant_d_disagreement' },
  { id: 'Q19', question: 'What is the required compaction MDD for Embankment under Clause 305.2?', expected_doc_code: 'TECH-SPEC', expected_page: 1, expected_answer_contains: ['95%'], role: 'engineer', packages: ['PKG-1'], category: 'tech_spec' },
  { id: 'Q20', question: 'How many days must structural concrete be cured under Clause 602.1?', expected_doc_code: 'TECH-SPEC', expected_page: 4, expected_answer_contains: ['14 days'], role: 'engineer', packages: ['PKG-1'], category: 'tech_spec' },
  { id: 'Q21', question: 'What does clause 15.2 say about termination notice?', expected_doc_code: 'GCC-2025', expected_page: 4, expected_answer_contains: ['14 days'], role: 'engineer', packages: ['PKG-1'], category: 'variant_a_exact_clause' },
  { id: 'Q22', question: 'What is the minimum night-time illumination level for active excavation workzones?', expected_doc_code: 'SAFETY-SOP', expected_page: 1, expected_answer_contains: ['50 lux'], role: 'engineer', packages: ['PKG-1'], category: 'other_doc' },
  { id: 'Q23', question: 'How many times per shift must unpaved haul roads be sprinkled with water?', expected_doc_code: 'EMP-2025', expected_page: 1, expected_answer_contains: ['3 times'], role: 'engineer', packages: ['PKG-1'], category: 'other_doc' },
  { id: 'Q24', question: 'What is the total pavement crust thickness above Subgrade in the Pavement Design Report?', expected_doc_code: 'PAVE-DESIGN', expected_page: 1, expected_answer_contains: ['610 mm', '150'], role: 'engineer', packages: ['PKG-1'], category: 'other_doc' },
  { id: 'Q25', question: 'Can pavement work be billed in an IPC without an Approved RFI?', expected_doc_code: 'BILL-SOP', expected_page: 1, expected_answer_contains: ['Approved RFI'], role: 'engineer', packages: ['PKG-1'], category: 'other_doc' },
  { id: 'Q26', question: 'What is the penalty for late submission of drone photogrammetry flights on Mars?', expected_doc_code: null, expected_page: null, expect_not_found: true, role: 'engineer', packages: ['PKG-1'], category: 'no_guessing' },
  { id: 'Q27', question: 'What is the 132 kV overhead line elevation requirement at Chainage 04+400 in PKG-1?', expected_doc_code: 'MOM-02-PKG1', expected_page: 1, expected_answer_contains: ['4.5 meters'], role: 'engineer', packages: ['PKG-1'], category: 'rbac_allowed' },
  { id: 'Q28', question: 'When must exposed embankment side slopes receive turfing and stone pitching before monsoon?', expected_doc_code: 'MOM-06', expected_page: 1, expected_answer_contains: ['15 June 2025'], role: 'engineer', packages: ['PKG-1'], category: 'minutes_all' },
];

async function main() {
  const manifest = [];
  for (const item of documentsManifest) {
    const outPath = path.join(PDF_DIR, item.filename);
    if (item.scanned) {
      await createScannedImagePdf(outPath, item.scanHeader, item.scanLines);
    } else {
      await createTextPdf(
        outPath,
        item.title,
        `Doc Code: ${item.doc_code} | Type: ${item.doc_type} | Issue: ${item.issue_date} | Effective: ${item.effective_date} | Package: ${item.package_scope}`,
        item.sections
      );
    }
    manifest.push({
      doc_code: item.doc_code,
      title: item.title,
      doc_type: item.doc_type,
      authority_rank: item.authority_rank,
      issue_date: item.issue_date,
      effective_date: item.effective_date,
      package_scope: item.package_scope,
      amends_doc_code: item.amends_doc_code,
      amends_clause: item.amends_clause,
      filename: item.filename,
    });
  }

  await createTextPdf(
    path.join(REPLACE_DIR, replacementDoc.filename),
    replacementDoc.title,
    `Doc Code: ${replacementDoc.doc_code} | Type: ${replacementDoc.doc_type} | Issue: ${replacementDoc.issue_date} | Effective: ${replacementDoc.effective_date} | Package: ${replacementDoc.package_scope}`,
    replacementDoc.sections
  );

  fs.writeFileSync(
    path.join(SAMPLE_DIR, 'manifest.json'),
    JSON.stringify(manifest, null, 2)
  );
  fs.writeFileSync(
    path.join(SAMPLE_DIR, 'eval_questions.json'),
    JSON.stringify(evalQuestions, null, 2)
  );

  console.log(`Generated ${manifest.length} sample PDFs in ${PDF_DIR}`);
  console.log(`Generated replacement PDF in ${REPLACE_DIR}`);
  console.log(`Generated ${evalQuestions.length} evaluation questions in ${path.join(SAMPLE_DIR, 'eval_questions.json')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
