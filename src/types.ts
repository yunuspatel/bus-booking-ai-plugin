export interface SearchParams {
  from: string;
  to: string;
  /** YYYY-MM-DD or DD-MM-YYYY */
  date: string;
  /** Only for platforms with `features.singleLady`: one woman travelling alone (the site forces 1 seat). */
  singleLady?: boolean;
}

export interface BusOption {
  /** Index as used by the site (SelectseatTab_N), 0-based */
  index: number;
  departureTime: string; // as shown, e.g. "04:30 PM"
  arrivalTime: string;
  busType: string;
  fromPrice: number | null;
  seatsAvailable: number | null;
}

export interface Passenger {
  name: string;
  gender: 'Male' | 'Female' | 'Other';
  /** The site has no age field today; kept so playbooks can collect it. Ignored (with a warning) if the form lacks it. */
  age?: number;
}

export interface Contact {
  mobile: string;
  email: string;
}

export type Stage = 'idle' | 'searched' | 'seats_selected' | 'points_selected' | 'passenger_filled' | 'at_payment';
