import {Product, ShopCategory, UdharCustomer} from '../types';

function daysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

const IMG_TOOR_DAL = './src/assets/images/prod_toor_dal_1797078291043.jpg';
const IMG_BASMATI_RICE = './src/assets/images/prod_basmati_rice_1797078291085.jpg';
const IMG_SUGAR_WHEAT = './src/assets/images/prod_sugar_wheat_1797078292621.jpg';
const IMG_PACKAGED_SNACKS = './src/assets/images/prod_packaged_snacks_1797078292258.jpg';
const IMG_DAIRY_STAPLES = './src/assets/images/prod_dairy_staples_1797078292451.jpg';
const IMG_MEDICAL_ITEMS = './src/assets/images/prod_medical_items_1797078292191.jpg';

export function getStarterCatalog(category: ShopCategory): Product[] {
  const now = new Date().toISOString();

  const grocery: Product[] = [
    {
      id: 'g-loose-1',
      name: 'Toor Dal (Loose)',
      nameMr: 'तूर डाळ (सुट्टी)',
      imageUrl: IMG_TOOR_DAL,
      category: 'grocery',
      isLoose: true,
      unit: 'kg',
      price: 150,
      stockQty: 42,
      minStockAlert: 10,
      updatedAt: now,
    },
    {
      id: 'g-loose-2',
      name: 'Kolam / Basmati Rice',
      nameMr: 'कोलम / बासमती तांदूळ',
      imageUrl: IMG_BASMATI_RICE,
      category: 'grocery',
      isLoose: true,
      unit: 'kg',
      price: 88,
      stockQty: 65,
      minStockAlert: 15,
      updatedAt: now,
    },
    {
      id: 'g-loose-3',
      name: 'Sugar (Sakhar)',
      nameMr: 'साखर (सुट्टी)',
      imageUrl: IMG_SUGAR_WHEAT,
      category: 'grocery',
      isLoose: true,
      unit: 'kg',
      price: 44,
      stockQty: 38,
      minStockAlert: 10,
      updatedAt: now,
    },
    {
      id: 'g-loose-4',
      name: 'Lokwan Wheat',
      nameMr: 'लोकवन गहू',
      imageUrl: IMG_SUGAR_WHEAT,
      category: 'grocery',
      isLoose: true,
      unit: 'kg',
      price: 42,
      stockQty: 50,
      minStockAlert: 12,
      updatedAt: now,
    },
    {
      id: 'g-loose-5',
      name: 'Moong Dal',
      nameMr: 'मूग डाळ',
      imageUrl: IMG_TOOR_DAL,
      category: 'grocery',
      isLoose: true,
      unit: 'kg',
      price: 132,
      stockQty: 6,
      minStockAlert: 8,
      updatedAt: now,
    },
    {
      id: 'g-loose-6',
      name: 'Groundnuts (Shengdane)',
      nameMr: 'शेंगदाणे',
      category: 'grocery',
      isLoose: true,
      unit: 'kg',
      price: 140,
      stockQty: 18,
      minStockAlert: 5,
      updatedAt: now,
    },
    {
      id: 'g-pkg-1',
      barcode: '8901058000105',
      name: 'Maggi 2-Minute Noodles 70g',
      nameMr: 'मॅगी नूडल्स 70g',
      imageUrl: IMG_PACKAGED_SNACKS,
      category: 'grocery',
      isLoose: false,
      unit: 'pack',
      price: 14,
      stockQty: 48,
      minStockAlert: 12,
      expiryDate: daysFromNow(120),
      updatedAt: now,
    },
    {
      id: 'g-pkg-2',
      barcode: '8901719110023',
      name: 'Parle-G Gold Biscuits',
      nameMr: 'पार्ले-जी बिस्कीट',
      imageUrl: IMG_PACKAGED_SNACKS,
      category: 'grocery',
      isLoose: false,
      unit: 'pack',
      price: 10,
      stockQty: 60,
      minStockAlert: 15,
      expiryDate: daysFromNow(9),
      updatedAt: now,
    },
    {
      id: 'g-pkg-3',
      barcode: '8901262010016',
      name: 'Amul Taaza Milk 500ml',
      nameMr: 'अमूल दूध 500ml',
      imageUrl: IMG_DAIRY_STAPLES,
      category: 'grocery',
      isLoose: false,
      unit: 'pack',
      price: 28,
      stockQty: 4,
      minStockAlert: 10,
      expiryDate: daysFromNow(3),
      updatedAt: now,
    },
    {
      id: 'g-pkg-4',
      barcode: '8904043901015',
      name: 'Tata Salt 1 kg',
      nameMr: 'टाटा मीठ 1 kg',
      imageUrl: IMG_DAIRY_STAPLES,
      category: 'grocery',
      isLoose: false,
      unit: 'pack',
      price: 28,
      stockQty: 30,
      minStockAlert: 8,
      expiryDate: daysFromNow(365),
      updatedAt: now,
    },
  ];

  const medical: Product[] = [
    {
      id: 'm-1',
      barcode: '8901248155012',
      name: 'Dolo 650mg Strip (15 Tabs)',
      nameMr: 'डोलो 650mg (१५ गोळ्या)',
      imageUrl: IMG_MEDICAL_ITEMS,
      category: 'medical',
      isLoose: false,
      unit: 'strip',
      price: 34,
      stockQty: 40,
      minStockAlert: 10,
      expiryDate: daysFromNow(240),
      updatedAt: now,
    },
    {
      id: 'm-2',
      barcode: '8901396351009',
      name: 'Dettol Antiseptic Liquid 250ml',
      nameMr: 'डेटॉल अँटिसेप्टिक 250ml',
      imageUrl: IMG_MEDICAL_ITEMS,
      category: 'medical',
      isLoose: false,
      unit: 'pcs',
      price: 125,
      stockQty: 14,
      minStockAlert: 5,
      expiryDate: daysFromNow(180),
      updatedAt: now,
    },
    {
      id: 'm-3',
      barcode: '8901571010110',
      name: 'Digene Gel Mint 200ml',
      nameMr: 'डायजीन सिरप 200ml',
      imageUrl: IMG_MEDICAL_ITEMS,
      category: 'medical',
      isLoose: false,
      unit: 'pcs',
      price: 145,
      stockQty: 3,
      minStockAlert: 6,
      expiryDate: daysFromNow(11),
      updatedAt: now,
    },
    {
      id: 'm-4',
      name: 'Paracetamol Syrup 60ml',
      nameMr: 'पॅरासिटामॉल सिरप 60ml',
      imageUrl: IMG_MEDICAL_ITEMS,
      category: 'medical',
      isLoose: false,
      unit: 'pcs',
      price: 55,
      stockQty: 22,
      minStockAlert: 5,
      expiryDate: daysFromNow(190),
      updatedAt: now,
    },
    {
      id: 'm-5',
      name: 'Surgical Cotton Roll (Loose)',
      nameMr: 'कॉटन रोल (सुट्टे / ग्रॅम)',
      category: 'medical',
      isLoose: true,
      unit: 'kg',
      price: 420,
      stockQty: 8,
      minStockAlert: 2,
      updatedAt: now,
    },
  ];

  const hardware: Product[] = [
    {
      id: 'h-1',
      name: 'Iron Nails 2-inch (Loose)',
      nameMr: 'लोखंडी खिळे २ इंच (सुट्टे)',
      category: 'hardware',
      isLoose: true,
      unit: 'kg',
      price: 120,
      stockQty: 25,
      minStockAlert: 5,
      updatedAt: now,
    },
    {
      id: 'h-2',
      name: 'Nylon Rope 8mm (Loose)',
      nameMr: 'नायलॉन दोरी (मीटर)',
      category: 'hardware',
      isLoose: true,
      unit: 'meter',
      price: 18,
      stockQty: 120,
      minStockAlert: 25,
      updatedAt: now,
    },
    {
      id: 'h-3',
      barcode: '8904123400102',
      name: 'Fevicol SH 500g',
      nameMr: 'फेविकॉल SH 500g',
      category: 'hardware',
      isLoose: false,
      unit: 'pcs',
      price: 265,
      stockQty: 12,
      minStockAlert: 4,
      expiryDate: daysFromNow(200),
      updatedAt: now,
    },
    {
      id: 'h-4',
      barcode: '8901860220118',
      name: 'Asian Paints Primer 1L',
      nameMr: 'प्रायमर पेंट 1 लिटर',
      category: 'hardware',
      isLoose: false,
      unit: 'pcs',
      price: 290,
      stockQty: 3,
      minStockAlert: 5,
      expiryDate: daysFromNow(12),
      updatedAt: now,
    },
  ];

  const stationery: Product[] = [
    {
      id: 's-1',
      barcode: '8902519001016',
      name: 'Classmate A4 Notebook 172 Pages',
      nameMr: 'क्लासमेट वही १७२ पाने',
      category: 'stationery',
      isLoose: false,
      unit: 'pcs',
      price: 65,
      stockQty: 45,
      minStockAlert: 10,
      updatedAt: now,
    },
    {
      id: 's-2',
      barcode: '8901765110029',
      name: 'Reynolds Trimax Blue Pen',
      nameMr: 'ट्रायमॅक्स पेन निळा',
      category: 'stationery',
      isLoose: false,
      unit: 'pcs',
      price: 50,
      stockQty: 4,
      minStockAlert: 10,
      updatedAt: now,
    },
    {
      id: 's-3',
      name: 'A4 Printing Paper (Loose Sheets)',
      nameMr: 'A4 झेरॉक्स पेपर (सुट्टे)',
      category: 'stationery',
      isLoose: false,
      unit: 'pcs',
      price: 2,
      stockQty: 500,
      minStockAlert: 100,
      updatedAt: now,
    },
  ];

  const other: Product[] = [
    {
      id: 'o-1',
      name: 'Gift Wrap Paper Roll',
      nameMr: 'गिफ्ट रॅप रोल',
      category: 'other',
      isLoose: false,
      unit: 'pcs',
      price: 30,
      stockQty: 25,
      minStockAlert: 5,
      updatedAt: now,
    },
    {
      id: 'o-2',
      name: 'Packaging Tape 2-inch',
      nameMr: 'पॅकिंग टेप',
      category: 'other',
      isLoose: false,
      unit: 'pcs',
      price: 45,
      stockQty: 18,
      minStockAlert: 5,
      updatedAt: now,
    },
    {
      id: 'o-3',
      name: 'Carry Bag / Loose Packing (Weight)',
      nameMr: 'कॅरी बॅग / पॅकिंग (सुट्टे)',
      category: 'other',
      isLoose: true,
      unit: 'kg',
      price: 160,
      stockQty: 15,
      minStockAlert: 3,
      updatedAt: now,
    },
  ];

  switch (category) {
    case 'grocery':
      return grocery;
    case 'medical':
      return medical;
    case 'hardware':
      return hardware;
    case 'stationery':
      return stationery;
    default:
      return other;
  }
}

export function getStarterUdharCustomers(category: ShopCategory): UdharCustomer[] {
  const now = new Date().toISOString();

  if (category === 'medical') {
    return [
      {
        id: 'udh-m-1',
        name: 'Prakash Jadhav',
        phone: '9822011223',
        totalCredit: 270,
        totalPaid: 0,
        balanceDue: 270,
        updatedAt: now,
        history: [
          {
            id: 'utx-m-1',
            createdAt: now,
            type: 'credit_given',
            amount: 270,
            note: 'Dolo 650mg Strip (2), Digene Gel 200ml (1)',
          },
        ],
      },
      {
        id: 'udh-m-2',
        name: 'Meena Sawant',
        phone: '9765432109',
        totalCredit: 125,
        totalPaid: 125,
        balanceDue: 0,
        updatedAt: now,
        history: [
          {
            id: 'utx-m-2',
            createdAt: now,
            type: 'credit_given',
            amount: 125,
            note: 'Dettol Antiseptic Liquid 250ml',
          },
          {
            id: 'utx-m-3',
            createdAt: now,
            type: 'payment_received',
            amount: 125,
            note: 'Paid via UPI',
            paymentMode: 'upi',
          },
        ],
      },
    ];
  }

  if (category === 'hardware') {
    return [
      {
        id: 'udh-h-1',
        name: 'Mahesh Mistri',
        phone: '9822011223',
        totalCredit: 555,
        totalPaid: 0,
        balanceDue: 555,
        updatedAt: now,
        history: [
          {
            id: 'utx-h-1',
            createdAt: now,
            type: 'credit_given',
            amount: 555,
            note: 'Fevicol SH 500g (1), Asian Paints Primer 1L (1)',
          },
        ],
      },
    ];
  }

  if (category === 'stationery') {
    return [
      {
        id: 'udh-s-1',
        name: 'Rohan Patil',
        phone: '9822011223',
        totalCredit: 180,
        totalPaid: 0,
        balanceDue: 180,
        updatedAt: now,
        history: [
          {
            id: 'utx-s-1',
            createdAt: now,
            type: 'credit_given',
            amount: 180,
            note: 'Classmate A4 Notebook (2), Reynolds Trimax Blue Pen (1)',
          },
        ],
      },
    ];
  }

  if (category === 'other') {
    return [
      {
        id: 'udh-o-1',
        name: 'Kiran Bhosale',
        phone: '9822011223',
        totalCredit: 150,
        totalPaid: 0,
        balanceDue: 150,
        updatedAt: now,
        history: [
          {
            id: 'utx-o-1',
            createdAt: now,
            type: 'credit_given',
            amount: 150,
            note: 'Gift Wrap Paper Roll (2), Packaging Tape (2)',
          },
        ],
      },
    ];
  }

  // Grocery default
  return [
    {
      id: 'udh-g-1',
      name: 'Suresh Deshmukh',
      phone: '9822011223',
      totalCredit: 450,
      totalPaid: 0,
      balanceDue: 450,
      updatedAt: now,
      history: [
        {
          id: 'utx-g-1',
          createdAt: now,
          type: 'credit_given',
          amount: 450,
          note: 'Toor Dal 2 kg, Basmati Rice 1 kg, Amul Taaza Milk 500ml',
        },
      ],
    },
    {
      id: 'udh-g-2',
      name: 'Anita Kulkarni',
      phone: '9765432109',
      totalCredit: 320,
      totalPaid: 320,
      balanceDue: 0,
      updatedAt: now,
      history: [
        {
          id: 'utx-g-2',
          createdAt: now,
          type: 'credit_given',
          amount: 320,
          note: 'Sugar 2 kg, Lokwan Wheat 5 kg, Tata Salt 1 kg',
        },
        {
          id: 'utx-g-3',
          createdAt: now,
          type: 'payment_received',
          amount: 320,
          note: 'Paid via UPI',
          paymentMode: 'upi',
        },
      ],
    },
  ];
}

export const KNOWN_BARCODE_FALLBACKS: Record<
  string,
  {name: string; suggestedPrice: number; imageUrl?: string}
> = {
  '8901058000105': {
    name: 'Maggi 2-Minute Noodles 70g',
    suggestedPrice: 14,
    imageUrl: IMG_PACKAGED_SNACKS,
  },
  '8901719110023': {
    name: 'Parle-G Gold Biscuits 100g',
    suggestedPrice: 10,
    imageUrl: IMG_PACKAGED_SNACKS,
  },
  '8901262010016': {
    name: 'Amul Taaza Milk 500ml',
    suggestedPrice: 28,
    imageUrl: IMG_DAIRY_STAPLES,
  },
  '8904043901015': {
    name: 'Tata Salt Iodized 1 kg',
    suggestedPrice: 28,
    imageUrl: IMG_DAIRY_STAPLES,
  },
  '8901491101837': {
    name: 'Lays Classic Salted Chips',
    suggestedPrice: 20,
    imageUrl: IMG_PACKAGED_SNACKS,
  },
  '8901030820656': {
    name: 'Surf Excel Quick Wash 1 kg',
    suggestedPrice: 135,
  },
  '8901396351009': {
    name: 'Dettol Antiseptic Liquid 250ml',
    suggestedPrice: 125,
    imageUrl: IMG_MEDICAL_ITEMS,
  },
  '8902519001016': {
    name: 'Classmate A4 Notebook 172p',
    suggestedPrice: 65,
  },
};
