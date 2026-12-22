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

// ---- browser assistant (voice/typed questions shown in the browser window) -------------------------------

export type AskKind = 'text' | 'choice' | 'confirm' | 'confirm_payment';

export interface AskOption {
  label: string;
  /** Returned as `optionValue` when the user picks this option. Defaults to the label. */
  value?: string;
  /** Short secondary line (fare, seats left, ...). */
  detail?: string;
}

export interface AskRequest {
  kind: AskKind;
  question: string;
  options?: AskOption[];
  hint?: string;
}

export type FormFieldType = 'text' | 'select' | 'number' | 'tel' | 'email' | 'checkbox';

export interface FormField {
  id: string;
  label: string;
  type: FormFieldType;
  /** For `select`. */
  options?: string[];
  /** Default false. Only what the booking truly needs should be required. */
  required?: boolean;
  hint?: string;
  /** Prefill with what the user already told you (name, seat...). They can edit it; it is shown with a green tick. */
  value?: string;
  /** Name/email-like fields: voice is always recognised as English so the site gets Latin script. Defaults to true for text/email/tel/number. */
  latin?: boolean;
}

export interface FormGroup { title: string; fields: FormField[] }

export interface FormRequest { title: string; groups: FormGroup[] }

export type AskVia = 'voice' | 'typed' | 'tap' | 'form';

/** What an ask tool returns. `waiting` means the user has not answered yet: call await_answer with the same id. */
export type AskOutcome =
  | { status: 'answered'; answer?: string; optionValue?: string; via: AskVia; language: string; groups?: { title: string; values: Record<string, string | boolean> }[] }
  | { status: 'waiting'; askId: string; message: string }
  | { status: 'timed_out' | 'closed'; message: string };
