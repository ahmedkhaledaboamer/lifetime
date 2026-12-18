// Fictional demonstration master data. Registration numbers, people, customers and suppliers
// are invented for the demo and do not represent real client records.

export type CompanyId = 'AE' | 'SA' | 'QA';
export const COMPANY_IDS: CompanyId[] = ['AE', 'SA', 'QA'];

export interface Company {
  id: CompanyId;
  name: string;
  nameAr: string;
  short: string;
  country: string;
  currency: string;
  vatRate: number;
  taxIdLabel: string;
  taxId: string;
  regNo: string;
  address: string;
  phone: string;
  email: string;
  fiscalYearStart: string;
  bank: string;
  color: string;
}

export const COMPANIES: Record<CompanyId, Company> = {
  AE: {
    id: 'AE', name: 'Life Time Fitness Trading LLC', nameAr: 'لايف تايم فتنس للتجارة ذ.م.م', short: 'LTF UAE',
    country: 'United Arab Emirates', currency: 'AED', vatRate: 5, taxIdLabel: 'TRN', taxId: '100000000000003 (demo)',
    regNo: 'DED 000000 (demo)', address: 'Al Quoz Industrial Area 3, Dubai, UAE', phone: '+971 4 000 0000',
    email: 'accounts.uae@ltf.demo', fiscalYearStart: '01-01', bank: 'Emirates NBD', color: '#2952e3',
  },
  SA: {
    id: 'SA', name: 'Life Time Fitness Trading Co.', nameAr: 'شركة لايف تايم فتنس للتجارة', short: 'LTF KSA',
    country: 'Saudi Arabia', currency: 'SAR', vatRate: 15, taxIdLabel: 'VAT No.', taxId: '300000000000003 (demo)',
    regNo: 'CR 1010000000 (demo)', address: 'King Fahd Road, Al Olaya, Riyadh, KSA', phone: '+966 11 000 0000',
    email: 'accounts.ksa@ltf.demo', fiscalYearStart: '01-01', bank: 'Al Rajhi Bank', color: '#0ea5a4',
  },
  QA: {
    id: 'QA', name: 'Life Time Fitness Trading WLL', nameAr: 'لايف تايم فتنس للتجارة ذ.م.م', short: 'LTF Qatar',
    country: 'Qatar', currency: 'QAR', vatRate: 0, taxIdLabel: 'CR No.', taxId: 'CR 000000 (demo)',
    regNo: 'CR 000000 (demo)', address: 'Salwa Road, Doha, Qatar', phone: '+974 4000 0000',
    email: 'accounts.qatar@ltf.demo', fiscalYearStart: '01-01', bank: 'Qatar National Bank', color: '#d97706',
  },
};

/** Demonstration exchange rates: value of 1 unit in AED. Labelled as demo rates in the UI. */
export const FX_TO_AED: Record<string, number> = { AED: 1, SAR: 0.9793, QAR: 1.0089, USD: 3.6725, EUR: 4.0 };
export const fxRate = (from: string, to: string) => FX_TO_AED[from] / FX_TO_AED[to];

/** Monthly EUR drift so foreign-currency invoices have realistic booking-rate differences. */
export function eurToAedOn(date: string) {
  const [y, m] = date.split('-').map(Number);
  const i = (y - 2025) * 12 + (m - 1);
  return Math.round((3.96 + 0.06 * Math.sin(i / 2.2) + i * 0.0025) * 10000) / 10000;
}
export function rateOn(from: string, to: string, date: string) {
  const f = from === 'EUR' ? eurToAedOn(date) : FX_TO_AED[from];
  const t = to === 'EUR' ? eurToAedOn(date) : FX_TO_AED[to];
  return f / t;
}

export const WAREHOUSES: Record<CompanyId, { name: string; type: string; city: string; main?: boolean }[]> = {
  AE: [
    { name: 'Dubai Main Warehouse', type: 'Distribution', city: 'Dubai', main: true },
    { name: 'Abu Dhabi Showroom', type: 'Showroom', city: 'Abu Dhabi' },
    { name: 'Sharjah Store', type: 'Store', city: 'Sharjah' },
  ],
  SA: [
    { name: 'Riyadh Central Warehouse', type: 'Distribution', city: 'Riyadh', main: true },
    { name: 'Jeddah Showroom', type: 'Showroom', city: 'Jeddah' },
    { name: 'Dammam Store', type: 'Store', city: 'Dammam' },
  ],
  QA: [
    { name: 'Doha Warehouse', type: 'Distribution', city: 'Doha', main: true },
    { name: 'Doha Showroom', type: 'Showroom', city: 'Doha' },
  ],
};

export type Category = 'Cardio' | 'Strength' | 'Free Weights' | 'Accessories' | 'Nutrition' | 'Recovery' | 'Service';
export const CATEGORIES: Category[] = ['Cardio', 'Strength', 'Free Weights', 'Accessories', 'Nutrition', 'Recovery'];

export interface Item {
  code: string; name: string; category: Category; uom: string; uoms: Record<string, number>;
  price: number; cost: number; demand: number; supplier: string; barcode: string;
  batch?: boolean; serial?: boolean; shelfMonths?: number; brand: string; service?: boolean;
}

// [code, name, category, stockUom, extra uoms, priceAED, costAED, monthlyDemandUAE, supplier, flags]
const RAW: [string, string, Category, string, Record<string, number>, number, number, number, string, string, string?][] = [
  ['TM-C900', 'Commercial Treadmill C900', 'Cardio', 'Nos', {}, 14500, 9600, 6, 'SUP-01', 'Titan Motion', 'serial'],
  ['TM-H500', 'Home Treadmill H500', 'Cardio', 'Nos', {}, 5200, 3300, 10, 'SUP-01', 'Titan Motion', 'serial'],
  ['BK-S300', 'Spin Bike S300', 'Cardio', 'Nos', {}, 4200, 2650, 12, 'SUP-02', 'CycleCore', 'serial'],
  ['BK-U200', 'Upright Bike U200', 'Cardio', 'Nos', {}, 3100, 1900, 8, 'SUP-02', 'CycleCore', 'serial'],
  ['EL-X700', 'Elliptical Cross Trainer X700', 'Cardio', 'Nos', {}, 7800, 5000, 5, 'SUP-02', 'CycleCore', 'serial'],
  ['RW-A400', 'Air Rower A400', 'Cardio', 'Nos', {}, 4600, 2900, 6, 'SUP-03', 'NordStrom Fitness', 'serial'],
  ['ST-M100', 'Stair Climber M100', 'Cardio', 'Nos', {}, 18900, 12800, 2, 'SUP-03', 'NordStrom Fitness', 'serial'],
  ['BK-AIR', 'Assault Air Bike', 'Cardio', 'Nos', {}, 3900, 2400, 7, 'SUP-01', 'Titan Motion', 'serial'],
  ['SM-PR01', 'Power Rack PR-01', 'Strength', 'Nos', {}, 6900, 4300, 4, 'SUP-04', 'IronForge', ''],
  ['SM-SM02', 'Smith Machine SM-02', 'Strength', 'Nos', {}, 11500, 7400, 2, 'SUP-04', 'IronForge', ''],
  ['SM-CC03', 'Cable Crossover CC-03', 'Strength', 'Nos', {}, 13800, 8900, 2, 'SUP-04', 'IronForge', ''],
  ['SM-LP04', 'Leg Press LP-04', 'Strength', 'Nos', {}, 12400, 8100, 2, 'SUP-05', 'Gulf Strength Systems', ''],
  ['SM-FB05', 'Adjustable Bench FB-05', 'Strength', 'Nos', {}, 1150, 640, 18, 'SUP-05', 'Gulf Strength Systems', ''],
  ['SM-FI06', 'Flat / Incline Bench FI-06', 'Strength', 'Nos', {}, 1650, 980, 10, 'SUP-05', 'Gulf Strength Systems', ''],
  ['SM-MP07', 'Multi-Gym Station MP-07', 'Strength', 'Nos', {}, 8900, 5800, 3, 'SUP-04', 'IronForge', ''],
  ['FW-DB25', 'Rubber Hex Dumbbell Set 2.5–25 kg', 'Free Weights', 'Set', {}, 2400, 1450, 14, 'SUP-06', 'IronForge', ''],
  ['FW-DB50', 'Rubber Hex Dumbbell Set 27.5–50 kg', 'Free Weights', 'Set', {}, 4800, 2950, 6, 'SUP-06', 'IronForge', ''],
  ['FW-KB16', 'Cast Iron Kettlebell 16 kg', 'Free Weights', 'Nos', { Box: 4 }, 160, 85, 90, 'SUP-06', 'IronForge', ''],
  ['FW-KB24', 'Cast Iron Kettlebell 24 kg', 'Free Weights', 'Nos', { Box: 2 }, 235, 128, 50, 'SUP-06', 'IronForge', ''],
  ['FW-OB20', 'Olympic Barbell 20 kg', 'Free Weights', 'Nos', {}, 890, 520, 20, 'SUP-07', 'BarPath', ''],
  ['FW-BP100', 'Bumper Plate Set 100 kg', 'Free Weights', 'Set', {}, 1950, 1180, 12, 'SUP-07', 'BarPath', ''],
  ['FW-PL25', 'Iron Plate 25 kg', 'Free Weights', 'Pair', {}, 420, 240, 30, 'SUP-07', 'BarPath', ''],
  ['FW-AD20', 'Adjustable Dumbbell 2–20 kg', 'Free Weights', 'Pair', {}, 1290, 760, 16, 'SUP-06', 'IronForge', ''],
  ['AC-YM6', 'Yoga Mat 6 mm', 'Accessories', 'Nos', { Box: 10, Carton: 40 }, 45, 18, 600, 'SUP-08', 'FlexiFit', ''],
  ['AC-RB5', 'Resistance Band Set', 'Accessories', 'Nos', { Box: 12, Carton: 48 }, 75, 28, 400, 'SUP-08', 'FlexiFit', ''],
  ['AC-JR01', 'Speed Jump Rope', 'Accessories', 'Nos', { Box: 20 }, 35, 12, 300, 'SUP-08', 'FlexiFit', ''],
  ['AC-FR45', 'Foam Roller 45 cm', 'Accessories', 'Nos', { Box: 12 }, 65, 26, 250, 'SUP-08', 'FlexiFit', ''],
  ['AC-GL01', 'Training Gloves', 'Accessories', 'Pair', { Box: 24 }, 55, 21, 280, 'SUP-09', 'GripPro', ''],
  ['AC-LB01', 'Lifting Belt', 'Accessories', 'Nos', {}, 120, 52, 120, 'SUP-09', 'GripPro', ''],
  ['AC-MB08', 'Medicine Ball 8 kg', 'Accessories', 'Nos', {}, 140, 68, 90, 'SUP-09', 'GripPro', ''],
  ['AC-PB55', 'Plyo Box 3-in-1', 'Accessories', 'Nos', {}, 480, 250, 25, 'SUP-05', 'Gulf Strength Systems', ''],
  ['AC-FL01', 'Rubber Gym Flooring Tile 1 m²', 'Accessories', 'Nos', { Box: 10 }, 95, 48, 500, 'SUP-12', 'Gulf Strength Systems', ''],
  ['AC-SB65', 'Stability Ball 65 cm', 'Accessories', 'Nos', {}, 70, 30, 160, 'SUP-08', 'FlexiFit', ''],
  ['NU-WPI2', 'Whey Protein Isolate 2 kg', 'Nutrition', 'Tub', { Box: 6 }, 260, 150, 300, 'SUP-10', 'PureForm Nutrition', 'batch'],
  ['NU-WPC1', 'Whey Protein Concentrate 1 kg', 'Nutrition', 'Tub', { Box: 12 }, 145, 82, 280, 'SUP-10', 'PureForm Nutrition', 'batch'],
  ['NU-CRE3', 'Creatine Monohydrate 300 g', 'Nutrition', 'Tub', { Box: 24 }, 95, 48, 220, 'SUP-10', 'PureForm Nutrition', 'batch'],
  ['NU-BCAA', 'BCAA Powder 400 g', 'Nutrition', 'Tub', { Box: 24 }, 110, 58, 180, 'SUP-13', 'PureForm Nutrition', 'batch'],
  ['NU-PRE3', 'Pre-Workout 300 g', 'Nutrition', 'Tub', { Box: 24 }, 120, 63, 160, 'SUP-13', 'PureForm Nutrition', 'batch'],
  ['NU-BAR12', 'Protein Bar Box (12 bars)', 'Nutrition', 'Box', { Carton: 12 }, 84, 44, 350, 'SUP-13', 'PureForm Nutrition', 'batch'],
  ['NU-ELEC', 'Electrolyte Sachets (20 pack)', 'Nutrition', 'Pack', { Carton: 24 }, 60, 27, 200, 'SUP-10', 'PureForm Nutrition', 'batch'],
  ['RC-MG01', 'Massage Gun Pro', 'Recovery', 'Nos', {}, 690, 360, 60, 'SUP-11', 'RecoverX', ''],
  ['RC-CP01', 'Compression Recovery Boots', 'Recovery', 'Nos', {}, 3900, 2350, 4, 'SUP-11', 'RecoverX', 'serial'],
  ['RC-IB01', 'Cold Plunge Ice Bath', 'Recovery', 'Nos', {}, 8500, 5600, 1, 'SUP-11', 'RecoverX', 'serial'],
  ['RC-ST01', 'Stretching Station', 'Recovery', 'Nos', {}, 2900, 1800, 2, 'SUP-05', 'Gulf Strength Systems', ''],
];

/** Adds the EAN-13 check digit to a 12-digit code. */
export function ean13(d12: string) { const s = d12.split('').reduce((a, ch, i) => a + Number(ch) * (i % 2 ? 3 : 1), 0); return d12 + ((10 - (s % 10)) % 10); }
export const ITEMS: Item[] = RAW.map((r, i) => ({
  code: r[0], name: r[1], category: r[2], uom: r[3], uoms: { [r[3]]: 1, ...r[4] }, price: r[5], cost: r[6],
  demand: r[7], supplier: r[8], brand: r[9], barcode: ean13('6291041' + String(10000 + i * 7).padStart(5, '0')),
  batch: r[10] === 'batch', serial: r[10] === 'serial', shelfMonths: r[10] === 'batch' ? 18 : undefined,
}));
export const ITEM: Record<string, Item> = Object.fromEntries(ITEMS.map((i) => [i.code, i]));
/** Service items: sold and billed like goods but never stocked. Kept out of ITEMS so stock pages ignore them. */
export const SERVICE_ITEMS: Item[] = ([
  ['SV-INST', 'Installation & Commissioning', 'Visit', 450], ['SV-PMV', 'Preventive Maintenance Visit', 'Visit', 350],
  ['SV-REP', 'Repair Labour', 'Hour', 220], ['SV-CALL', 'Call-out Charge', 'Visit', 150], ['SV-AMC', 'Annual Maintenance Contract (per machine)', 'Year', 1200],
] as [string, string, string, number][]).map(([code, name, uom, price]) => ({ code, name, category: 'Service' as Category, uom, uoms: { [uom]: 1 }, price, cost: 0, demand: 0, supplier: '', barcode: '', brand: 'Lifetime Fitness Service', service: true }));
for (const x of SERVICE_ITEMS) ITEM[x.code] = x;
/** Export details printed on commercial invoices. */
export const HS_CODE: Record<Category, string> = { Cardio: '9506.91', Strength: '9506.91', 'Free Weights': '9506.91', Accessories: '9506.99', Nutrition: '2106.10', Recovery: '9019.10', Service: '—' };
export const UNIT_KG: Record<Category, number> = { Cardio: 145, Strength: 180, 'Free Weights': 22, Accessories: 1.5, Nutrition: 2.4, Recovery: 3 , Service: 0 };

export interface Supplier {
  id: string; name: string; country: string; currency: string; terms: number; leadDays: number;
  contact: string; email: string; phone: string; category: string; internal?: CompanyId;
}
export const SUPPLIERS: Supplier[] = [
  { id: 'SUP-01', name: 'Titan Motion Manufacturing Co.', country: 'China', currency: 'USD', terms: 60, leadDays: 28, contact: 'Li Wei', email: 'sales@titanmotion.demo', phone: '+86 21 0000 0001', category: 'Cardio equipment' },
  { id: 'SUP-02', name: 'CycleCore Industries Ltd.', country: 'Taiwan', currency: 'USD', terms: 60, leadDays: 24, contact: 'Chen Hao', email: 'export@cyclecore.demo', phone: '+886 2 0000 0002', category: 'Cardio equipment' },
  { id: 'SUP-03', name: 'NordStrom Fitness GmbH', country: 'Germany', currency: 'EUR', terms: 45, leadDays: 21, contact: 'Jonas Weber', email: 'orders@nordstrom-fitness.demo', phone: '+49 30 0000 0003', category: 'Cardio equipment' },
  { id: 'SUP-04', name: 'IronForge Equipment FZE', country: 'UAE', currency: 'AED', terms: 45, leadDays: 6, contact: 'Ravi Kumar', email: 'sales@ironforge.demo', phone: '+971 6 000 0004', category: 'Strength machines' },
  { id: 'SUP-05', name: 'Gulf Strength Systems LLC', country: 'UAE', currency: 'AED', terms: 30, leadDays: 5, contact: 'Ahmed Saleh', email: 'info@gulfstrength.demo', phone: '+971 4 000 0005', category: 'Strength & accessories' },
  { id: 'SUP-06', name: 'Emirates Weights Trading LLC', country: 'UAE', currency: 'AED', terms: 30, leadDays: 4, contact: 'Nadia Farouk', email: 'sales@emiratesweights.demo', phone: '+971 4 000 0006', category: 'Free weights' },
  { id: 'SUP-07', name: 'BarPath Sports Equipment', country: 'UAE', currency: 'AED', terms: 30, leadDays: 5, contact: 'Karim Haddad', email: 'orders@barpath.demo', phone: '+971 4 000 0007', category: 'Free weights' },
  { id: 'SUP-08', name: 'FlexiFit Accessories Trading', country: 'UAE', currency: 'AED', terms: 30, leadDays: 3, contact: 'Maria Santos', email: 'sales@flexifit.demo', phone: '+971 4 000 0008', category: 'Accessories' },
  { id: 'SUP-09', name: 'GripPro Sports LLC', country: 'UAE', currency: 'AED', terms: 30, leadDays: 4, contact: 'Sameer Ali', email: 'trade@grippro.demo', phone: '+971 6 000 0009', category: 'Accessories' },
  { id: 'SUP-10', name: 'PureForm Nutrition Distribution', country: 'UAE', currency: 'AED', terms: 45, leadDays: 5, contact: 'Hana Yousef', email: 'b2b@pureform.demo', phone: '+971 4 000 0010', category: 'Sports nutrition' },
  { id: 'SUP-11', name: 'RecoverX Wellness Supplies', country: 'UAE', currency: 'AED', terms: 30, leadDays: 6, contact: 'Tom Becker', email: 'sales@recoverx.demo', phone: '+971 4 000 0011', category: 'Recovery equipment' },
  { id: 'SUP-12', name: 'Arabian Flooring Solutions', country: 'Saudi Arabia', currency: 'SAR', terms: 30, leadDays: 7, contact: 'Majed Al Harbi', email: 'sales@arabianflooring.demo', phone: '+966 11 000 0012', category: 'Flooring' },
  { id: 'SUP-13', name: 'Najd Nutrition Wholesale', country: 'Saudi Arabia', currency: 'SAR', terms: 45, leadDays: 6, contact: 'Fahad Al Otaibi', email: 'orders@najdnutrition.demo', phone: '+966 11 000 0013', category: 'Sports nutrition' },
  { id: 'SUP-14', name: 'Al Waha Logistics & Clearing', country: 'UAE', currency: 'AED', terms: 15, leadDays: 1, contact: 'Yousuf Ibrahim', email: 'ops@alwahalogistics.demo', phone: '+971 4 000 0014', category: 'Freight & customs' },
  { id: 'SUP-15', name: 'Doha Fitness Supplies WLL', country: 'Qatar', currency: 'QAR', terms: 30, leadDays: 4, contact: 'Jassim Al Kuwari', email: 'sales@dohafitness.demo', phone: '+974 4000 0015', category: 'Accessories' },
  { id: 'SUP-16', name: 'TaiPower Fitness Co.', country: 'Taiwan', currency: 'USD', terms: 60, leadDays: 30, contact: 'Lin Mei', email: 'export@taipower.demo', phone: '+886 4 0000 0016', category: 'Cardio equipment' },
  { id: 'SUP-17', name: 'LTF UAE (Inter-company)', country: 'UAE', currency: 'AED', terms: 30, leadDays: 5, contact: 'Group Procurement', email: 'procurement@ltf.demo', phone: '+971 4 000 0000', category: 'Inter-company', internal: 'AE' },
  { id: 'SUP-18', name: 'Riyadh Office Services Est.', country: 'Saudi Arabia', currency: 'SAR', terms: 30, leadDays: 2, contact: 'Saad Al Dosari', email: 'billing@riyadhoffice.demo', phone: '+966 11 000 0018', category: 'Services' },
];
export const SUPPLIER: Record<string, Supplier> = Object.fromEntries(SUPPLIERS.map((s) => [s.id, s]));

export type CustomerGroup = 'Gym Chain' | 'Hotel & Corporate' | 'Retail Partner' | 'Studio' | 'Walk-in' | 'Inter-company';
export interface Customer {
  id: string; name: string; company: CompanyId; group: CustomerGroup; city: string; contact: string; email: string; phone: string;
  creditLimit: number; terms: number; discount: number; reliability: 'good' | 'average' | 'slow'; weight: number; taxId?: string;
  salesPerson: string; pdc?: boolean; internal?: CompanyId;
}

const GROUP_DEFAULTS: Record<CustomerGroup, { discount: number; terms: number }> = {
  'Gym Chain': { discount: 8, terms: 45 }, 'Hotel & Corporate': { discount: 5, terms: 45 }, 'Retail Partner': { discount: 10, terms: 30 },
  Studio: { discount: 3, terms: 30 }, 'Walk-in': { discount: 0, terms: 0 }, 'Inter-company': { discount: 0, terms: 30 },
};

// [id, name, company, group, city, contact, creditLimit(local), reliability, weight, salesPerson, pdc]
const RAWC: [string, string, CompanyId, CustomerGroup, string, string, number, 'good' | 'average' | 'slow', number, string, boolean?][] = [
  ['CUS-001', 'FitZone Gyms LLC', 'AE', 'Gym Chain', 'Dubai', 'Khalid Mansour', 600000, 'average', 10, 'SP-01', true],
  ['CUS-002', 'Marina Wellness Club', 'AE', 'Studio', 'Dubai', 'Elena Petrova', 90000, 'slow', 4, 'SP-02'],
  ['CUS-003', 'Sportsline Retail LLC', 'AE', 'Retail Partner', 'Dubai', 'Anil Kapoor', 250000, 'good', 8, 'SP-02', true],
  ['CUS-004', 'Palm Jumeirah Resort & Spa', 'AE', 'Hotel & Corporate', 'Dubai', 'James O’Neill', 300000, 'good', 5, 'SP-01'],
  ['CUS-005', 'Abu Dhabi Athletic Centre', 'AE', 'Gym Chain', 'Abu Dhabi', 'Hamad Al Nuaimi', 400000, 'good', 7, 'SP-03', true],
  ['CUS-006', 'CrossBox Studios', 'AE', 'Studio', 'Dubai', 'Lucas Martin', 80000, 'average', 4, 'SP-02'],
  ['CUS-007', 'Sharjah Fitness Hub', 'AE', 'Gym Chain', 'Sharjah', 'Rashid Al Shamsi', 200000, 'slow', 5, 'SP-03'],
  ['CUS-008', 'Desert Peak Corporate Wellness', 'AE', 'Hotel & Corporate', 'Abu Dhabi', 'Fatima Al Hosani', 150000, 'good', 3, 'SP-01'],
  ['CUS-009', 'ActiveLife Sports Stores', 'AE', 'Retail Partner', 'Al Ain', 'Vikram Shah', 180000, 'average', 6, 'SP-03'],
  ['CUS-010', 'Pulse Boutique Fitness', 'AE', 'Studio', 'Dubai', 'Chloe Bennett', 60000, 'good', 3, 'SP-02'],
  ['CUS-011', 'Ras Al Khaimah Sports Club', 'AE', 'Hotel & Corporate', 'Ras Al Khaimah', 'Saeed Al Qasimi', 120000, 'average', 3, 'SP-03'],
  ['CUS-012', 'Walk-in Customer UAE', 'AE', 'Walk-in', 'Dubai', 'Counter sales', 0, 'good', 5, 'SP-02'],
  ['CUS-013', 'Riyadh Strength Clubs Co.', 'SA', 'Gym Chain', 'Riyadh', 'Abdullah Al Saud', 700000, 'average', 10, 'SP-04', true],
  ['CUS-014', 'Jeddah Active Living', 'SA', 'Studio', 'Jeddah', 'Noura Al Harbi', 120000, 'good', 4, 'SP-05'],
  ['CUS-015', 'Al Nakheel Sports Retail', 'SA', 'Retail Partner', 'Riyadh', 'Turki Al Mutairi', 300000, 'good', 7, 'SP-04'],
  ['CUS-016', 'Eastern Province Fitness Co.', 'SA', 'Gym Chain', 'Dammam', 'Majid Al Ghamdi', 400000, 'slow', 6, 'SP-05', true],
  ['CUS-017', 'Red Sea Resorts Wellness', 'SA', 'Hotel & Corporate', 'Jeddah', 'Sarah Al Zahrani', 250000, 'good', 4, 'SP-05'],
  ['CUS-018', 'Olaya Women’s Fitness Studio', 'SA', 'Studio', 'Riyadh', 'Reem Al Qahtani', 90000, 'average', 4, 'SP-04'],
  ['CUS-019', 'Makkah Sports Equipment Est.', 'SA', 'Retail Partner', 'Makkah', 'Omar Bakr', 200000, 'average', 5, 'SP-05'],
  ['CUS-020', 'Al Khobar Athletic Club', 'SA', 'Gym Chain', 'Al Khobar', 'Faisal Al Dossary', 260000, 'good', 5, 'SP-04'],
  ['CUS-021', 'Saudi Corporate Health Programs', 'SA', 'Hotel & Corporate', 'Riyadh', 'Hind Al Shehri', 180000, 'good', 3, 'SP-04'],
  ['CUS-022', 'Walk-in Customer KSA', 'SA', 'Walk-in', 'Riyadh', 'Counter sales', 0, 'good', 6, 'SP-05'],
  ['CUS-023', 'Tabuk Fitness Centre', 'SA', 'Studio', 'Tabuk', 'Yazeed Al Anazi', 70000, 'slow', 2, 'SP-05'],
  ['CUS-024', 'Qassim Sports Traders', 'SA', 'Retail Partner', 'Buraidah', 'Sultan Al Rasheed', 150000, 'average', 3, 'SP-04'],
  ['CUS-025', 'Doha Athletic Club', 'QA', 'Gym Chain', 'Doha', 'Jassim Al Thani', 250000, 'good', 8, 'SP-06', true],
  ['CUS-026', 'Pearl Fitness Studio', 'QA', 'Studio', 'The Pearl', 'Layla Haddad', 70000, 'average', 4, 'SP-06'],
  ['CUS-027', 'West Bay Corporate Towers', 'QA', 'Hotel & Corporate', 'Doha', 'Mark Robinson', 150000, 'good', 4, 'SP-06'],
  ['CUS-028', 'Lusail Sports Retail WLL', 'QA', 'Retail Partner', 'Lusail', 'Hassan Al Marri', 120000, 'slow', 5, 'SP-06'],
  ['CUS-029', 'Al Wakrah Fitness Centre', 'QA', 'Gym Chain', 'Al Wakrah', 'Nasser Al Kaabi', 110000, 'average', 4, 'SP-06'],
  ['CUS-030', 'Aspire Wellness Residences', 'QA', 'Hotel & Corporate', 'Doha', 'Amira Saleh', 90000, 'good', 3, 'SP-06'],
  ['CUS-031', 'Walk-in Customer Qatar', 'QA', 'Walk-in', 'Doha', 'Counter sales', 0, 'good', 3, 'SP-06'],
  ['CUS-032', 'Corniche CrossFit Box', 'QA', 'Studio', 'Doha', 'Ali Al Sulaiti', 50000, 'average', 2, 'SP-06'],
  ['CUS-033', 'Mirdif Family Sports Club', 'AE', 'Studio', 'Dubai', 'Priyanka Rao', 70000, 'good', 3, 'SP-02'],
  ['CUS-034', 'Fujairah Beach Hotel', 'AE', 'Hotel & Corporate', 'Fujairah', 'Daniel Fischer', 100000, 'average', 2, 'SP-03'],
  ['CUS-035', 'LTF KSA (Inter-company)', 'AE', 'Inter-company', 'Riyadh', 'Group Procurement', 5000000, 'good', 0, 'SP-01'],
  ['CUS-036', 'LTF Qatar (Inter-company)', 'AE', 'Inter-company', 'Doha', 'Group Procurement', 5000000, 'good', 0, 'SP-01'],
];

export const CUSTOMERS: Customer[] = RAWC.map((r, i) => ({
  id: r[0], name: r[1], company: r[2], group: r[3], city: r[4], contact: r[5], creditLimit: r[6], reliability: r[7], weight: r[8],
  salesPerson: r[9], pdc: !!r[10], discount: GROUP_DEFAULTS[r[3]].discount, terms: GROUP_DEFAULTS[r[3]].terms,
  email: r[3] === 'Walk-in' ? '' : r[1].toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '').slice(0, 24) + '@client.demo',
  phone: (r[2] === 'AE' ? '+971 5' : r[2] === 'SA' ? '+966 5' : '+974 ') + String(10000000 + i * 7919).slice(0, 8),
  taxId: r[3] === 'Walk-in' ? undefined : r[2] === 'AE' ? '1002' + String(300000000 + i * 1237).slice(0, 9) + '03' : r[2] === 'SA' ? '3104' + String(500000000 + i * 3571).slice(0, 9) + '03' : 'CR ' + (70000 + i * 31),
  internal: r[0] === 'CUS-035' ? 'SA' : r[0] === 'CUS-036' ? 'QA' : undefined,
}));
export const CUSTOMER: Record<string, Customer> = Object.fromEntries(CUSTOMERS.map((c) => [c.id, c]));

export const SALES_PERSONS: Record<string, { name: string; company: CompanyId }> = {
  'SP-01': { name: 'Yousef Al Marzouqi', company: 'AE' }, 'SP-02': { name: 'Neha Varghese', company: 'AE' },
  'SP-03': { name: 'Tariq Hassan', company: 'AE' }, 'SP-04': { name: 'Mohammed Al Shammari', company: 'SA' },
  'SP-05': { name: 'Lama Al Ghamdi', company: 'SA' }, 'SP-06': { name: 'Joseph Mathew', company: 'QA' },
};

export interface Account { code: string; name: string; root: 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense'; group: string; parent?: string; isGroup?: boolean; bank?: boolean; cf?: 'operating' | 'investing' | 'financing' | 'cash'; }

export const COA: Account[] = [
  { code: '1000', name: 'Assets', root: 'Asset', group: 'Assets', isGroup: true },
  { code: '1100', name: 'Cash and Bank', root: 'Asset', group: 'Current Assets', parent: '1000', isGroup: true },
  { code: '1110', name: 'Cash in Hand', root: 'Asset', group: 'Current Assets', parent: '1100', cf: 'cash' },
  { code: '1120', name: 'Main Operating Bank', root: 'Asset', group: 'Current Assets', parent: '1100', bank: true, cf: 'cash' },
  { code: '1130', name: 'Collections Bank Account', root: 'Asset', group: 'Current Assets', parent: '1100', bank: true, cf: 'cash' },
  { code: '1200', name: 'Accounts Receivable', root: 'Asset', group: 'Current Assets', parent: '1000', cf: 'operating' },
  { code: '1300', name: 'Stock in Hand', root: 'Asset', group: 'Current Assets', parent: '1000', cf: 'operating' },
  { code: '1400', name: 'VAT Input (Recoverable)', root: 'Asset', group: 'Current Assets', parent: '1000', cf: 'operating' },
  { code: '1450', name: 'Employee Advances & Loans', root: 'Asset', group: 'Current Assets', parent: '1000', cf: 'operating' },
  { code: '1500', name: 'Prepaid Expenses', root: 'Asset', group: 'Current Assets', parent: '1000', cf: 'operating' },
  { code: '1600', name: 'Furniture, Fixtures & Equipment', root: 'Asset', group: 'Fixed Assets', parent: '1000', cf: 'investing' },
  { code: '1610', name: 'Accumulated Depreciation', root: 'Asset', group: 'Fixed Assets', parent: '1000', cf: 'operating' },
  { code: '2000', name: 'Liabilities', root: 'Liability', group: 'Liabilities', isGroup: true },
  { code: '2100', name: 'Accounts Payable', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '2150', name: 'Stock Received But Not Billed', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '2200', name: 'VAT Output (Payable)', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '2300', name: 'Freight & Customs Payable', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '2400', name: 'Accrued Expenses', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '2500', name: 'Corporate Tax & Zakat Payable', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '2450', name: 'Salaries Payable', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '2460', name: 'Social Insurance & Pension Payable', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '2470', name: 'End of Service Benefits Provision', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '2600', name: 'Customer Advances', root: 'Liability', group: 'Current Liabilities', parent: '2000', cf: 'operating' },
  { code: '3000', name: 'Equity', root: 'Equity', group: 'Equity', isGroup: true },
  { code: '3100', name: 'Share Capital', root: 'Equity', group: 'Equity', parent: '3000', cf: 'financing' },
  { code: '3200', name: 'Retained Earnings', root: 'Equity', group: 'Equity', parent: '3000', cf: 'financing' },
  { code: '4000', name: 'Income', root: 'Income', group: 'Income', isGroup: true },
  { code: '4100', name: 'Sales', root: 'Income', group: 'Revenue', parent: '4000' },
  { code: '4200', name: 'Sales Returns', root: 'Income', group: 'Revenue', parent: '4000' },
  { code: '4250', name: 'Sales Rebates & Allowances', root: 'Income', group: 'Revenue', parent: '4000' },
  { code: '4300', name: 'Other Income', root: 'Income', group: 'Other Income', parent: '4000' },
  { code: '5000', name: 'Cost of Sales', root: 'Expense', group: 'Cost of Sales', isGroup: true },
  { code: '5100', name: 'Cost of Goods Sold', root: 'Expense', group: 'Cost of Sales', parent: '5000' },
  { code: '5200', name: 'Stock Adjustment', root: 'Expense', group: 'Cost of Sales', parent: '5000' },
  { code: '5300', name: 'Damaged & Expired Stock Write-off', root: 'Expense', group: 'Cost of Sales', parent: '5000' },
  { code: '6000', name: 'Operating Expenses', root: 'Expense', group: 'Operating Expenses', isGroup: true },
  { code: '6100', name: 'Salaries & Wages', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6110', name: 'Social Insurance & Pension (Employer)', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6120', name: 'End of Service Benefits', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6200', name: 'Rent', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6300', name: 'Utilities', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6400', name: 'Marketing & Advertising', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6500', name: 'Logistics & Delivery', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6600', name: 'Depreciation', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6700', name: 'Bank Charges', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6800', name: 'General & Administrative', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '6900', name: 'Exchange Gain / Loss', root: 'Expense', group: 'Operating Expenses', parent: '6000' },
  { code: '7000', name: 'Taxes on Profit', root: 'Expense', group: 'Taxes on Profit', isGroup: true },
  { code: '7100', name: 'Corporate Tax / Zakat Expense', root: 'Expense', group: 'Taxes on Profit', parent: '7000' },
];
export const ACCOUNT: Record<string, Account> = Object.fromEntries(COA.map((a) => [a.code, a]));
export const accountName = (code: string, c?: CompanyId) => `${code} · ${ACCOUNT[code]?.name ?? code}${c ? ' - ' + c : ''}`;

// ---------------- Users, roles and permissions ----------------
export type ModuleKey = 'dashboard' | 'companies' | 'sales' | 'purchase' | 'inventory' | 'finance' | 'tax' | 'reports' | 'approvals' | 'users' | 'settings' | 'hr';
export type Level = 'none' | 'read' | 'write';
export type ApprovalKind = 'Sales Order' | 'Purchase Order' | 'Payment Request' | 'Journal Entry' | 'Stock Adjustment' | 'Leave Request' | 'Expense Claim' | 'Cash Advance / Loan';
export const APPROVAL_KINDS: ApprovalKind[] = ['Sales Order', 'Purchase Order', 'Payment Request', 'Journal Entry', 'Stock Adjustment', 'Leave Request', 'Expense Claim', 'Cash Advance / Loan'];
export const MODULES: { key: ModuleKey; label: string }[] = [
  { key: 'dashboard', label: 'Dashboard' }, { key: 'companies', label: 'Company Management' }, { key: 'sales', label: 'Sales & CRM' },
  { key: 'purchase', label: 'Purchase' }, { key: 'inventory', label: 'Inventory' }, { key: 'finance', label: 'Finance & Accounting' },
  { key: 'tax', label: 'Tax & E-Invoicing' }, { key: 'reports', label: 'Financial Reports' }, { key: 'approvals', label: 'Workflow & Approvals' },
  { key: 'users', label: 'User Management' }, { key: 'settings', label: 'Settings' }, { key: 'hr', label: 'HR & Payroll' },
];

export interface Role { name: string; description: string; perms: Record<ModuleKey, Level>; approve: ApprovalKind[] }
const P = (s: string): Record<ModuleKey, Level> => {
  const keys = MODULES.map((m) => m.key);
  const out: any = {};
  keys.forEach((k, i) => (out[k] = s[i] === 'w' ? 'write' : s[i] === 'r' ? 'read' : 'none'));
  return out;
};
//                       dash comp sales purch inv fin tax rep appr users sett hr
export const DEFAULT_ROLES: Role[] = [
  { name: 'Super Admin', description: 'Full access to every module, company and approval.', perms: P('wwwwwwwwwwww'), approve: [...APPROVAL_KINDS] },
  { name: 'Finance Manager', description: 'Owns accounting, tax and reporting. Approves payments and journals.', perms: P('rrrrrwwrw-rr'), approve: ['Payment Request', 'Journal Entry'] },
  { name: 'Accountant', description: 'Posts day-to-day accounting entries. Cannot approve.', perms: P('r-rrrwwrr---'), approve: [] },
  { name: 'Sales Manager', description: 'Runs quote-to-cash. Approves sales orders over credit limit.', perms: P('r-w-r--rw---'), approve: ['Sales Order'] },
  { name: 'Purchase Manager', description: 'Runs procure-to-pay. Approves purchase orders.', perms: P('r--wr--rw---'), approve: ['Purchase Order'] },
  { name: 'Inventory Manager', description: 'Owns warehouses and stock. Approves stock adjustments.', perms: P('r-rrw--rw---'), approve: ['Stock Adjustment'] },
  { name: 'HR Manager', description: 'Owns employees, attendance, leave and payroll. Approves leave, expense claims and staff loans.', perms: P('r------rw--w'), approve: ['Leave Request', 'Expense Claim', 'Cash Advance / Loan'] },
];

export interface User { id: string; name: string; email: string; role: string; companies: CompanyId[]; department: string; title: string; active: boolean }
export const DEFAULT_USERS: User[] = [
  { id: 'U-01', name: 'Omar Haddad', email: 'omar.haddad@ltf.demo', role: 'Super Admin', companies: ['AE', 'SA', 'QA'], department: 'Management', title: 'Group CEO', active: true },
  { id: 'U-02', name: 'Priya Nair', email: 'priya.nair@ltf.demo', role: 'Finance Manager', companies: ['AE', 'SA', 'QA'], department: 'Finance', title: 'Group Finance Manager', active: true },
  { id: 'U-03', name: 'Rahul Menon', email: 'rahul.menon@ltf.demo', role: 'Accountant', companies: ['AE'], department: 'Finance', title: 'Accountant, UAE', active: true },
  { id: 'U-04', name: 'Faisal Al Qahtani', email: 'faisal.alqahtani@ltf.demo', role: 'Accountant', companies: ['SA'], department: 'Finance', title: 'Accountant, KSA', active: true },
  { id: 'U-05', name: 'Sara Al Mansoori', email: 'sara.almansoori@ltf.demo', role: 'Sales Manager', companies: ['AE', 'SA', 'QA'], department: 'Sales', title: 'Head of Sales', active: true },
  { id: 'U-06', name: 'Daniel Costa', email: 'daniel.costa@ltf.demo', role: 'Purchase Manager', companies: ['AE', 'SA', 'QA'], department: 'Procurement', title: 'Procurement Manager', active: true },
  { id: 'U-07', name: 'Imran Sheikh', email: 'imran.sheikh@ltf.demo', role: 'Inventory Manager', companies: ['AE', 'SA'], department: 'Warehouse', title: 'Warehouse Manager', active: true },
  { id: 'U-09', name: 'Mariam Khoury', email: 'mariam.khoury@ltf.demo', role: 'HR Manager', companies: ['AE', 'SA', 'QA'], department: 'HR & Admin', title: 'Group HR Manager', active: true },
  { id: 'U-08', name: 'Neha Varghese', email: 'neha.varghese@ltf.demo', role: 'Sales Manager', companies: ['AE'], department: 'Sales', title: 'Key Account Manager', active: true },
];

// ---------------- cost centres ----------------
export interface CostCentre { code: string; name: string; c: CompanyId; type: string; wh?: string }
/** One cost centre per branch (its warehouse or showroom) plus Head Office for shared overheads. */
export const COST_CENTRES: Record<CompanyId, CostCentre[]> = Object.fromEntries((Object.keys(WAREHOUSES) as CompanyId[]).map((c) => [c, [
  { code: `CC-${c}-00`, name: 'Head Office', c, type: 'Overheads' },
  ...WAREHOUSES[c].map((w, i) => ({ code: `CC-${c}-${String(i + 1).padStart(2, '0')}`, name: `${w.city} ${w.type === 'Distribution' ? 'Distribution' : w.type}`, c, type: w.type === 'Distribution' ? 'Wholesale' : 'Retail', wh: w.name })),
]])) as Record<CompanyId, CostCentre[]>;
export const COST_CENTRE: Record<string, CostCentre> = Object.fromEntries(Object.values(COST_CENTRES).flat().map((x) => [x.code, x]));
export const ccOfWh = (c: CompanyId, wh?: string) => (COST_CENTRES[c].find((x) => x.wh === wh) ?? COST_CENTRES[c].find((x) => x.wh && WAREHOUSES[c].find((w) => w.main)?.name === x.wh))!.code;

// ---------------- imported master data ----------------
// Imports add to the master lists in memory. The store replays them on every load, so the lists are
// first cut back to the built-in records to keep replays from duplicating them.
const BASE = { c: CUSTOMERS.length, s: SUPPLIERS.length, i: ITEMS.length };
export function resetImportedMasters() {
  for (const x of CUSTOMERS.splice(BASE.c)) delete CUSTOMER[x.id];
  for (const x of SUPPLIERS.splice(BASE.s)) delete SUPPLIER[x.id];
  for (const x of ITEMS.splice(BASE.i)) delete ITEM[x.code];
}
export const isImported = { customer: (id: string) => CUSTOMERS.findIndex((x) => x.id === id) >= BASE.c, supplier: (id: string) => SUPPLIERS.findIndex((x) => x.id === id) >= BASE.s, item: (code: string) => ITEMS.findIndex((x) => x.code === code) >= BASE.i };
export function upsertMaster(kind: 'customer' | 'supplier' | 'item', rec: any) {
  const [list, map, key] = kind === 'customer' ? [CUSTOMERS, CUSTOMER, 'id'] : kind === 'supplier' ? [SUPPLIERS, SUPPLIER, 'id'] : [ITEMS, ITEM, 'code'];
  const i = (list as any[]).findIndex((x) => x[key] === rec[key]);
  if (i >= 0) { Object.assign((list as any[])[i], rec); } else { (list as any[]).push(rec); (map as any)[rec[key]] = rec; }
}
export { GROUP_DEFAULTS };
