export type ShopCategory = 'grocery' | 'medical' | 'hardware' | 'stationery' | 'other';

export type Language =
  | 'en'
  | 'mr'
  | 'hi'
  | 'gu'
  | 'ta'
  | 'te'
  | 'kn'
  | 'bn'
  | 'ml'
  | 'pa'
  | 'or'
  | 'as';

export type ProductUnit = 'kg' | 'litre' | 'pcs' | 'pack' | 'meter' | 'strip';

export type PaymentMode = 'upi' | 'cash' | 'bank' | 'udhar' | 'split';

export interface PaymentSplit {
  cash: number;
  upi: number;
  bank: number;
  udhar: number;
}

export type ExpenseCategory =
  | 'rent'
  | 'electricity'
  | 'salary'
  | 'transport'
  | 'supplies'
  | 'other';

export interface ShopExpense {
  id: string;
  category: ShopCategory;
  expenseType: ExpenseCategory;
  amount: number;
  note: string;
  paymentMode: 'cash' | 'upi' | 'bank';
  createdAt: string;
}

export interface AdminUser {
  uid?: string;
  email?: string;
  name: string;
  phone: string;
  pin: string;
  isFirstAdmin: boolean;
  loggedInAt: string;
}

export interface ShopSettings {
  shopName: string;
  category: ShopCategory;
  customCategoryName: string;
  address: string;
  upiId: string;
  upiApp: 'Google Pay' | 'PhonePe' | 'Paytm' | 'BHIM' | 'Any UPI';
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  gstPercent: number;
}

export interface Product {
  id: string;
  barcode?: string;
  name: string;
  nameMr?: string;
  imageUrl?: string;
  category: ShopCategory;
  isLoose: boolean;
  unit: ProductUnit;
  price: number;
  costPrice?: number;
  stockQty: number;
  minStockAlert: number;
  expiryDate?: string; // YYYY-MM-DD
  updatedAt: string;
}

export interface CartItem {
  id: string;
  productId: string;
  name: string;
  nameMr?: string;
  imageUrl?: string;
  isLoose: boolean;
  unit: ProductUnit;
  unitPrice: number;
  costPrice?: number;
  quantity: number;
  weightLabel?: string;
  lineTotal: number;
}

export interface DiscountConfig {
  type: 'flat' | 'percent';
  value: number;
}

export interface BillRecord {
  id: string;
  billNumber: string;
  createdAt: string;
  items: CartItem[];
  subtotal: number;
  discountType: 'flat' | 'percent';
  discountValue: number;
  discountAmount: number;
  gstPercent: number;
  gstAmount: number;
  totalAmount: number;
  paymentMode: PaymentMode;
  paymentSplit?: PaymentSplit;
  customerName?: string;
  customerPhone?: string;
  status: 'completed' | 'cancelled';
}

export interface StockInLogItem {
  productId: string;
  productName: string;
  addedQty: number;
  unit: ProductUnit;
  costPrice?: number;
  sellingPrice?: number;
}

export interface StockInLog {
  id: string;
  createdAt: string;
  supplierNote: string;
  photoDataUrl?: string;
  items: StockInLogItem[];
}

export interface UdharTransaction {
  id: string;
  createdAt: string;
  type: 'credit_given' | 'payment_received';
  amount: number;
  note: string;
  billNumber?: string;
  paymentMode?: 'cash' | 'upi' | 'bank';
}

export interface UdharCustomer {
  id: string;
  name: string;
  phone: string;
  totalCredit: number;
  totalPaid: number;
  balanceDue: number;
  updatedAt: string;
  history: UdharTransaction[];
}
