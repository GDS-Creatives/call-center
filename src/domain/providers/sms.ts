export interface SmsSendResult {
  /** Provider correlation ID. This is not proof of handset delivery. */
  providerMessageId: string;
  /** Provider acceptance state, normally queued. */
  status: string;
}

export interface SendOtpInput {
  /** Destination in E.164 form. */
  to: string;
  /** Complete SMS body. Providers must not log or persist it beyond delivery. */
  body: string;
}

export interface SmsProvider {
  sendOtp(input: SendOtpInput): Promise<SmsSendResult>;
}

export interface SmsSendErrorOptions {
  code: string;
  retryable: boolean;
  userMessage: string;
  providerCode?: string;
  httpStatus?: number;
  retryAfterSeconds?: number;
}

/**
 * Provider-safe failure. The user-facing message must never contain provider
 * response bodies, secrets, message content, or OTP codes.
 */
export class SmsSendError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly userMessage: string;
  readonly providerCode?: string;
  readonly httpStatus?: number;
  readonly retryAfterSeconds?: number;

  constructor(options: SmsSendErrorOptions) {
    super(options.userMessage);
    this.name = "SmsSendError";
    this.code = options.code;
    this.retryable = options.retryable;
    this.userMessage = options.userMessage;
    this.providerCode = options.providerCode;
    this.httpStatus = options.httpStatus;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}
