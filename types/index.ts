export type BusinessServiceCategory = 'barbing' | 'spa' | 'hair'
export type ServiceCategory = BusinessServiceCategory | 'general'

export interface Service {
  id: string
  name: string
  detail: string
  category: ServiceCategory
  durationMinutes: number
  price: number
  color: string
  iconColor: string
  isActive: boolean
  addons: ServiceAddon[]
}

export interface ServiceAddon {
  id: string
  name: string
  price: number
  durationMinutes: number
  availableTimeSlots: string[]
  isActive: boolean
}

export type SelectedServiceAddon = Pick<ServiceAddon, 'id' | 'name' | 'price' | 'durationMinutes'>

export interface Appointment {
  id: string
  businessId: string
  serviceId?: string
  clientName: string
  clientEmail?: string
  clientPhone?: string
  serviceName: string
  selectedAddons?: SelectedServiceAddon[]
  time: string
  date: string
  createdAt?: string
  amount: number
  deposit_paid_kobo: number
  payment_status: 'unpaid' | 'paid'
  paymentMethod?: string
  paymentReference?: string
  balancePaidKobo?: number
  balancePaymentStatus?: 'unpaid' | 'pending' | 'paid'
  balancePaymentMethod?: string
  balancePaymentReference?: string
  balancePaymentUrl?: string
  balancePaidAt?: string
  status: 'Half Paid' | 'Fully Paid' | 'Paid' | 'Confirmed' | 'Pending' | 'Archived' | 'Rejected' | 'Cancelled'
}

export interface Business {
  id: string
  name: string
  slug: string
  ownerName: string
  email: string
  phone: string
  address?: string
  location: string
  rating: number
  services: Service[]
  status: 'active' | 'onboarding'
}

export interface NotificationItem {
  id: string
  title: string
  message: string
  time: string
  type: 'booking' | 'payment' | 'alert'
  read: boolean
}

export interface Client {
  id: string
  name: string
  email: string
  phone: string
  totalBookings: number
  totalSpent: number
  lastVisit: string
  status: 'VIP' | 'Regular' | 'New'
}

export interface BusinessSettings {
  businessId?: string
  slug?: string
  businessName: string
  ownerName: string
  logoUrl?: string
  email: string
  phone: string
  location: string
  timezone: string
  currency: string
  autoConfirm: boolean
  emailAlerts: boolean
  cancellationWindow: string
  pricingPlan: 'payg' | 'monthly_subscription' | null
  subscriptionStatus: 'inactive' | 'pending' | 'active' | 'past_due' | 'cancelled'
  subscriptionCurrentPeriodEnd?: string
  subscriptionMonthlyFeeKobo: number
  subscriptionTransactionFeePercent: number
}

export interface MetricSummary {
  netRevenue: number
  paidBookings: number
  returningClientsPercent: number
  openSlots: number
}
