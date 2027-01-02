<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Button, ErrorState, Input, Skeleton } from '@desk/ui';
import { ApiError, apiFetch } from '../api/client.js';
import { useSessionStore, type User } from '../stores/session.js';

const route = useRoute();
const router = useRouter();
const session = useSessionStore();

const status = ref<'pending' | 'password' | 'success' | 'error'>('pending');
const error = ref<ApiError | null>(null);

// Password step: a link opened in a browser that did not sign up asks for the password.
const token = String(route.query.token ?? '');
const password = ref('');
const submitting = ref(false);
const errorCode = ref('');
const formEl = ref<HTMLFormElement | null>(null);
const causeMessages = {
  validation_failed: {
    title: 'Enter your password',
    description: 'The password field is empty.',
  },
  unauthenticated: {
    title: 'Wrong password',
    description: 'Check it and try again, or reset it.',
  },
  rate_limited: {
    title: 'Too many attempts',
    description: 'Wait a few minutes, then try again.',
  },
};

async function finish(user: User) {
  session.signIn(user);
  status.value = 'success';
  await router.push('/');
}

// The form replaces the skeleton, and the button loses focus while it is disabled.
async function focusPassword() {
  await nextTick();
  formEl.value?.querySelector('input')?.focus();
}

function failed(err: unknown) {
  status.value = 'error';
  error.value =
    err instanceof ApiError ? err : new ApiError('validation_failed', 'Verification failed', 0);
}

// A new link for an expired one, without going through the sign-up form again.
const resendEmail = ref('');
const resendState = ref<'idle' | 'sending' | 'sent'>('idle');

onMounted(async () => {
  if (!token) {
    status.value = 'error';
    error.value = new ApiError('validation_failed', 'Missing verification token', 400);
    return;
  }
  try {
    const res = await apiFetch<{ user: User }>('/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
    await finish(res.user);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'unauthenticated') {
      status.value = 'password';
      await focusPassword();
      return;
    }
    failed(err);
  }
});

async function onSubmit() {
  errorCode.value = '';
  submitting.value = true;
  try {
    const res = await apiFetch<{ user: User }>('/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ token, password: password.value }),
    });
    await finish(res.user);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') {
      failed(err);
    } else {
      errorCode.value = err instanceof ApiError ? err.code : 'internal';
      await focusPassword();
    }
  } finally {
    submitting.value = false;
  }
}

async function resend() {
  if (!resendEmail.value) return;
  resendState.value = 'sending';
  try {
    await apiFetch('/auth/verify/resend', {
      method: 'POST',
      body: JSON.stringify({ email: resendEmail.value }),
    });
  } catch {
    // Always show "sent" regardless — the endpoint itself never reveals whether the email
    // exists, so a network-level failure is the only distinguishable case, and even that isn't
    // worth surfacing differently here.
  } finally {
    resendState.value = 'sent';
  }
}
</script>

<template>
  <main class="auth-view surface">
    <h1>Verify your email</h1>
    <Skeleton v-if="status === 'pending'" />
    <template v-else-if="status === 'password'">
      <p>
        Enter your password to confirm your email. We ask for it when the link opens in a different
        browser from the one you signed up in.
      </p>
      <form ref="formEl" @submit.prevent="onSubmit">
        <Input v-model="password" type="password" label="Password" />
        <div v-if="errorCode" role="alert">
          <ErrorState :key="errorCode" :code="errorCode" :cause-messages="causeMessages" />
        </div>
        <Button type="submit" :loading="submitting" :disabled="submitting">Confirm email</Button>
      </form>
      <p class="auth-links"><router-link to="/forgot">Forgot password?</router-link></p>
    </template>
    <ErrorState
      v-else-if="status === 'error'"
      :code="error?.code ?? 'validation_failed'"
      title="That link expired or was already used"
      description="Enter your email to get a new verification link."
    >
      <template #action>
        <p v-if="resendState === 'sent'">
          If that email has an account, a new verification link is on its way.
        </p>
        <form v-else class="resend-form" @submit.prevent="resend">
          <Input v-model="resendEmail" type="email" label="Email" placeholder="you@example.com" />
          <Button type="submit" :loading="resendState === 'sending'">Get a new link</Button>
        </form>
      </template>
    </ErrorState>
  </main>
</template>

<style scoped>
.auth-view {
  max-width: 28rem;
  box-sizing: border-box;
  width: calc(100% - 2 * var(--gutter));
  margin: var(--space-8) auto;
  padding: var(--space-5);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  font-family: var(--font-sans);
  color: var(--color-fg);
}
.auth-view h1 {
  margin: 0;
  font-size: var(--text-2xl);
  line-height: var(--leading-2xl);
  font-weight: 600;
  letter-spacing: var(--tracking-tight);
}
.auth-view p {
  margin: 0;
  line-height: var(--leading-md);
}
form,
.resend-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.auth-links {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.auth-links a {
  display: inline-flex;
  align-items: center;
  min-height: var(--target-min);
  color: var(--color-fg);
  text-decoration: underline;
}
@media (min-width: 1024px) {
  .auth-links a {
    min-height: 24px;
  }
}
</style>
