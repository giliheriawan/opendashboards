import { config, isSelfHosted, secrets, type Environment } from "@/config";

import { createLocalSecretBox } from "./local-encrypted";
import { createKmsSecretBox } from "./kms";
import { plaintextSecretBox } from "./plaintext";
import { SecretStorageNotConfiguredError, type SecretBox, type SecretProvider } from "./types";

export * from "./types";

/** What secret storage needs from the configuration. */
export type SecretSettings = {
  environment: Environment;
  kmsKeyId: string | undefined;
  kmsRoleArn?: string;
  allowPlaintext: boolean;
};

const current = (): SecretSettings => {
  const { env, secrets: settings } = config();
  return { environment: env, kmsKeyId: secrets.kmsKeyId(), kmsRoleArn: secrets.kmsRoleArn(), allowPlaintext: settings.allowPlaintext };
};

/** Plaintext is allowed only where the settings allow it and only locally, whatever a settings file says. */
const plaintextAllowed = (settings: SecretSettings) => settings.allowPlaintext && settings.environment === "local";

/**
 * Which provider this deployment uses: KMS when a KMS key is configured,
 * else plaintext locally where the settings allow it. Anywhere else without
 * KMS throws: secrets are never stored unencrypted there.
 */
export function getSecretBox(settings?: SecretSettings): SecretBox {
  if (!settings && isSelfHosted()) {
    const key = process.env.DATA_ENCRYPTION_KEY;
    if (!key || !/^[a-f\d]{64}$/i.test(key)) throw new SecretStorageNotConfiguredError();
    return createLocalSecretBox(key);
  }
  settings ??= current();
  if (settings.kmsKeyId && settings.kmsRoleArn) return createKmsSecretBox(settings.kmsKeyId, { roleArn: settings.kmsRoleArn });
  if (!plaintextAllowed(settings)) throw new SecretStorageNotConfiguredError();
  warnPlaintextOnce();
  return plaintextSecretBox;
}

/** For the UI: which provider is in use, without throwing. */
export function getSecretMode(settings?: SecretSettings): SecretProvider | "unconfigured" {
  if (!settings && isSelfHosted()) return "local-encrypted";
  settings ??= current();
  if (settings.kmsKeyId && settings.kmsRoleArn) return "kms";
  return plaintextAllowed(settings) ? "plaintext" : "unconfigured";
}

let warned = false;
function warnPlaintextOnce() {
  if (warned) return;
  warned = true;
  console.warn("[opendashboards] Secrets are stored unencrypted (no KMS_KEY_ID). Local development only.");
}
