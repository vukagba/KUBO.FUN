import { randomBytes } from "node:crypto";
import { rpcFetch } from "@/lib/kubo/rpc-fetch";
import { NextRequest, NextResponse } from "next/server";
import { RpcProvider, type TypedData } from "starknet";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import {
  normalizeStarknetAddress,
  normalizeStarknetFelt,
  verifyKuboLaunchEvent,
} from "@/lib/kubo/verify-launch-event";
import { KUBO_CHAIN_CONFIG } from "@/lib/kubo/network-config";


const CHAIN_ID = "SN_MAIN";
const BUCKET = "token-media";
const MAX_SIZE = 8 * 1024 * 1024;

const IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

function jsonError(error: string, status: number) {
  return NextResponse.json({ success: false, error }, { status });
}

function readProfile(form: FormData) {
  const description = String(form.get("description") ?? "").trim();
  const websiteUrl = String(form.get("websiteUrl") ?? "").trim();
  const xUrl = String(form.get("xUrl") ?? "").trim();
  const telegramUrl = String(form.get("telegramUrl") ?? "").trim();

  if (
    description.length > 500 ||
    websiteUrl.length > 200 ||
    xUrl.length > 200 ||
    telegramUrl.length > 200
  ) {
    throw new Error("Token profile fields exceed the allowed length.");
  }

  for (const value of [websiteUrl, xUrl, telegramUrl]) {
    if (!value) continue;
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Error("Invalid protocol");
      }
    } catch {
      throw new Error("Website and social links must be valid HTTP or HTTPS URLs.");
    }
  }

  return {
    description: description || null,
    website_url: websiteUrl || null,
    x_url: xUrl || null,
    telegram_url: telegramUrl || null,
  };
}


function readPartialOwnerProfile(form: FormData): Record<string, string | null> {
  const fields = [
    ["description", "description", 500],
    ["websiteUrl", "website_url", 200],
    ["xUrl", "x_url", 200],
    ["telegramUrl", "telegram_url", 200],
  ] as const;
  const profile: Record<string, string | null> = {};
  for (const [formKey, profileKey, maxLength] of fields) {
    if (!form.has(formKey)) continue;
    const value = String(form.get(formKey) ?? "").trim();
    if (value.length > maxLength) throw new Error("Token profile fields exceed the allowed length.");
    if (profileKey !== "description" && value) {
      try {
        const parsed = new URL(value);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Invalid protocol");
      } catch {
        throw new Error("Website and social links must be valid HTTP or HTTPS URLs.");
      }
    }
    profile[profileKey] = value || null;
  }
  return profile;
}

async function uploadLogo(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  file: FormDataEntryValue | null,
) {
  if (file === null) return null;

  if (!(file instanceof File)) {
    throw new Error("Invalid logo upload.");
  }

  const extension = IMAGE_TYPES[file.type];
  if (!extension) {
    throw new Error("Only PNG, JPG and WebP images are accepted.");
  }

  if (file.size === 0 || file.size > MAX_SIZE) {
    throw new Error("Images must be between 1 byte and 8 MB.");
  }

  const path = `logos/${randomBytes(16).toString("hex")}.${extension}`;
  const { error } = await admin.storage.from(BUCKET).upload(
    path,
    await file.arrayBuffer(),
    { contentType: file.type, upsert: false },
  );

  if (error) {
    console.error("Token logo upload failed:", error.message);
    throw new Error("Image upload failed. Please try again.");
  }

  const { data } = admin.storage.from(BUCKET).getPublicUrl(path);
  return { url: data.publicUrl, path };
}

async function removeUploadedLogo(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  path: string | null,
) {
  if (!path) return;
  const { error } = await admin.storage.from(BUCKET).remove([path]);
  if (error) console.error("Could not clean up uploaded logo:", error.message);
}

export async function POST(request: NextRequest) {
  if (!isSameRequestOrigin(request)) {
    return jsonError("Invalid request origin.", 403);
  }

  const admin = createSupabaseAdminClient();

  try {
    const form = await request.formData();
    const mode = String(form.get("mode") ?? "");
    const tokenAddress = normalizeStarknetAddress(form.get("tokenAddress"));

    if (!tokenAddress) {
      return jsonError("Invalid token address.", 400);
    }

    const logoFile = form.get("file");

    if (mode === "creator") {
      const profile = readProfile(form);
      const address = normalizeStarknetAddress(form.get("address"));
      const transactionHash = normalizeStarknetFelt(form.get("transactionHash"));
      const nonce = String(form.get("nonce") ?? "");
      const signatureText = String(form.get("signature") ?? "");

      if (!address || !transactionHash || !/^0x[0-9a-f]{62}$/i.test(nonce)) {
        return jsonError("The creator challenge details are invalid.", 400);
      }

      let signature: string[];
      try {
        const parsed: unknown = JSON.parse(signatureText);
        if (
          !Array.isArray(parsed) ||
          parsed.length === 0 ||
          !parsed.every((item) => typeof item === "string")
        ) {
          throw new Error("Invalid signature");
        }
        signature = parsed;
      } catch {
        return jsonError("A valid wallet signature is required.", 400);
      }

      const domain = request.nextUrl.host;
      const now = new Date().toISOString();

      const { data: challenge, error: challengeError } = await admin
        .from("wallet_auth_challenges")
        .select("nonce,chain_id,address_normalized,domain,typed_data,expires_at,consumed_at")
        .eq("nonce", nonce)
        .eq("chain_id", CHAIN_ID)
        .eq("address_normalized", address)
        .eq("domain", domain)
        .is("consumed_at", null)
        .gt("expires_at", now)
        .maybeSingle();

      if (challengeError) {
        console.error("Creator challenge lookup failed:", challengeError.message);
        return jsonError("Could not verify the creator challenge.", 503);
      }

      if (!challenge) {
        return jsonError("The creator challenge is invalid, expired or already used.", 401);
      }

      const typedData = challenge.typed_data as TypedData & {
        primaryType?: string;
        message?: Record<string, unknown>;
      };

      const message = typedData.message;
      if (
        typedData.primaryType !== "KuboFunCreatorProfile" ||
        !message ||
        normalizeStarknetAddress(message.address) !== address ||
        normalizeStarknetAddress(message.tokenAddress) !== tokenAddress ||
        normalizeStarknetFelt(message.transactionHash) !== transactionHash ||
        message.nonce !== nonce ||
        message.domain !== domain ||
        Number(message.expirationTime) <= Math.floor(Date.now() / 1000)
      ) {
        return jsonError("The signed challenge does not match this token submission.", 401);
      }

      try {
        const provider = new RpcProvider({
          nodeUrl: KUBO_CHAIN_CONFIG.mainnet.rpcUrl, baseFetch: rpcFetch,
        });
        const valid = await provider.verifyMessageInStarknet(
          typedData,
          signature,
          address,
        );
        if (!valid) {
          return jsonError("The wallet signature could not be verified.", 401);
        }
      } catch (error) {
        console.error("Creator signature verification failed:", error);
        return jsonError("The wallet signature could not be verified.", 401);
      }

      const launch = await verifyKuboLaunchEvent({
        transactionHash,
        tokenAddress,
        creatorAddress: address,
      });

      const { data: consumed, error: consumeError } = await admin
        .from("wallet_auth_challenges")
        .update({ consumed_at: new Date().toISOString() })
        .eq("nonce", nonce)
        .is("consumed_at", null)
        .gt("expires_at", new Date().toISOString())
        .select("nonce")
        .maybeSingle();

      if (consumeError || !consumed) {
        return jsonError("The creator challenge has already been used or expired.", 409);
      }

      const { data: existing, error: existingError } = await admin
        .from("token_metadata")
        .select("token_address")
        .eq("token_address", launch.tokenAddress)
        .maybeSingle();

      if (existingError) {
        console.error("Existing profile lookup failed:", existingError.message);
        return jsonError("Could not check the existing token profile.", 503);
      }

      let uploadedPath: string | null = null;

      try {
        const uploaded = await uploadLogo(admin, logoFile);
        uploadedPath = uploaded?.path ?? null;

        if (existing) {
          const creatorProfile = readPartialOwnerProfile(form);
          if (uploaded) creatorProfile.logo_url = uploaded.url;
          if (Object.keys(creatorProfile).length === 0 || Object.values(creatorProfile).some((value) => value === null)) {
            return jsonError("Enter a value for the missing profile field before saving.", 400);
          }

          const { error: updateError } = await admin.rpc(
            "creator_fill_missing_token_profile",
            {
              p_token_address: launch.tokenAddress,
              p_profile: creatorProfile,
            },
          );

          if (updateError) {
            await removeUploadedLogo(admin, uploadedPath);
            const message = updateError.message || "";
            if (message.includes("locked")) {
              return jsonError("This field has already been saved and is locked. Only the platform admin can change it.", 409);
            }
            console.error("Creator one-time profile fill failed:", message);
            return jsonError("Could not save this missing profile field. Please check that the creator profile migration is applied.", 503);
          }
        } else {
          const { error: insertError } = await admin
            .from("token_metadata")
            .insert({
              token_address: launch.tokenAddress,
              logo_url: uploaded?.url ?? null,
              ...profile,
            });

          if (insertError) {
            if (insertError.code === "23505") {
              await removeUploadedLogo(admin, uploadedPath);
              return jsonError("The token profile was just created. Refresh the token page and fill any remaining empty fields there.", 409);
            }
            throw insertError;
          }
        }
      } catch (error) {
        await removeUploadedLogo(admin, uploadedPath);
        throw error;
      }

      return NextResponse.json({ success: true, logoUrl: uploadedPath ? admin.storage.from(BUCKET).getPublicUrl(uploadedPath).data.publicUrl : null });
    }

    if (mode === "owner_update") {
      const supabase = await createServerSupabaseClient();
      const { data: authData, error: authError } = await supabase.auth.getUser();

      if (authError || !authData.user) {
        return jsonError("Platform owner authentication is required.", 401);
      }

      const configuredOwner = normalizeStarknetAddress(
        process.env.KUBOFUN_OWNER_WALLET,
      );

      if (!configuredOwner) {
        return jsonError("Platform owner wallet is not configured on the server.", 503);
      }

      const { data: identities, error: identityError } = await admin
        .from("wallet_auth_identities")
        .select("address_normalized")
        .eq("user_id", authData.user.id)
        .eq("chain_id", CHAIN_ID);

      if (identityError) {
        console.error("Owner identity lookup failed:", identityError.message);
        return jsonError("Could not verify the platform owner wallet.", 503);
      }

      const isOwner = (identities ?? []).some(
        (identity) =>
          normalizeStarknetAddress(identity.address_normalized) === configuredOwner,
      );

      if (!isOwner) {
        return jsonError("Only the verified platform owner can edit token profiles.", 403);
      }

      let uploadedPath: string | null = null;

      try {
        const uploaded = await uploadLogo(admin, logoFile);
        uploadedPath = uploaded?.path ?? null;

        const ownerProfile = readPartialOwnerProfile(form);
        if (Object.keys(ownerProfile).length === 0 && logoFile === null) {
          return jsonError("Choose at least one profile field to update.", 400);
        }

        if (uploaded) ownerProfile.logo_url = uploaded.url;

        const { error: updateError } = await admin.rpc(
          "owner_update_token_profile",
          {
            p_token_address: tokenAddress,
            p_owner_wallet: configuredOwner,
            p_actor_user_id: authData.user.id,
            p_profile: ownerProfile,
          },
        );

        if (updateError) {
          console.error("Audited owner profile update failed:", updateError.message);
          await removeUploadedLogo(admin, uploadedPath);
          return jsonError(
            "The owner audit migration is not available or the profile update failed. No profile change was confirmed.",
            503,
          );
        }
      } catch (error) {
        await removeUploadedLogo(admin, uploadedPath);
        throw error;
      }

      return NextResponse.json({ success: true, logoUrl: uploadedPath ? admin.storage.from(BUCKET).getPublicUrl(uploadedPath).data.publicUrl : null });
    }

    return jsonError("Unsupported token profile operation.", 400);
  } catch (error) {
    console.error("Token metadata POST failed:", error);
    return jsonError(
      error instanceof Error ? error.message : "Could not save token metadata.",
      400,
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json(
        { success: false, error: "Supabase server configuration is missing." },
        { status: 500 }
      );
    }

    const tokenAddress = String(request.nextUrl.searchParams.get("tokenAddress") || "").toLowerCase();
    if (!/^0x[0-9a-f]{1,64}$/.test(tokenAddress)) {
      return NextResponse.json(
        { success: false, error: "Invalid token address." },
        { status: 400 }
      );
    }

    const query = new URLSearchParams({
      select: "description,website_url,x_url,telegram_url,logo_url,banner_url,gallery_urls",
      token_address: `eq.${tokenAddress}`,
      limit: "1",
    });
    const response = await fetch(`${supabaseUrl}/rest/v1/token_metadata?${query.toString()}`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      cache: "no-store",
    });

    if (!response.ok) {
      const detail = await response.text();
      console.error("Supabase metadata read failed:", response.status, detail);
      return NextResponse.json(
        { success: false, error: "Could not load token metadata." },
        { status: 502 }
      );
    }

    const rows = await response.json();
    let canEdit = false;
    try {
      const supabase = await createServerSupabaseClient();
      const { data: authData } = await supabase.auth.getUser();
      const configuredOwner = normalizeStarknetAddress(process.env.KUBOFUN_OWNER_WALLET);
      if (authData.user && configuredOwner) {
        const admin = createSupabaseAdminClient();
        const { data: identities } = await admin
          .from("wallet_auth_identities")
          .select("address_normalized")
          .eq("user_id", authData.user.id)
          .eq("chain_id", CHAIN_ID);
        canEdit = (identities ?? []).some(
          (identity) => normalizeStarknetAddress(identity.address_normalized) === configuredOwner,
        );
      }
    } catch {
      canEdit = false;
    }
    return NextResponse.json({
      success: true,
      metadata: Array.isArray(rows) ? rows[0] ?? null : null,
      canEdit,
    });
  } catch (error) {
    console.error("Token metadata read error:", error);
    return NextResponse.json(
      { success: false, error: "Could not load token metadata." },
      { status: 500 }
    );
  }
}
