import "server-only";

export interface SmsProvider {
  send(phone: string, message: string): Promise<void>;
}

export class TwilioSmsProvider implements SmsProvider {
  constructor(private readonly accountSid: string, private readonly authToken: string, private readonly from: string) {}

  async send(phone: string, message: string) {
    const body = new URLSearchParams({ To: `+66${phone.slice(1)}`, From: this.from, Body: message });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.accountSid}:${this.authToken}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      cache: "no-store",
    });
    if (!response.ok) throw new Error("SMS delivery failed");
  }
}

export class ThaiBulkSmsProvider implements SmsProvider {
  constructor(private readonly apiKey: string, private readonly apiSecret: string, private readonly sender: string) {}

  async send(phone: string, message: string) {
    const response = await fetch("https://api-v2.thaibulksms.com/sms", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.apiKey}:${this.apiSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ msisdn: `66${phone.slice(1)}`, message, sender: this.sender }),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("SMS delivery failed");
  }
}

export function getSmsProvider(): SmsProvider | null {
  const provider = process.env.MEMBER_SMS_PROVIDER?.toLowerCase();
  if (provider === "twilio") {
    const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_PHONE_NUMBER: from } = process.env;
    return sid && token && from ? new TwilioSmsProvider(sid, token, from) : null;
  }
  if (provider === "thaibulksms") {
    const { THAIBULKSMS_API_KEY: key, THAIBULKSMS_API_SECRET: secret, THAIBULKSMS_SENDER: sender } = process.env;
    return key && secret && sender ? new ThaiBulkSmsProvider(key, secret, sender) : null;
  }
  return null;
}
