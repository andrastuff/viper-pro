import * as React from "react";

export function GmailIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path fill="#EA4335" d="M24 24.9L40 13.5V36a4 4 0 0 1-4 4H34V22L24 29.5 14 22v18h-2a4 4 0 0 1-4-4V13.5l16 11.4z" />
      <path fill="#4285F4" d="M36 8H12a4 4 0 0 0-4 4v1.5l16 11.4 16-11.4V12a4 4 0 0 0-4-4z" />
      <path fill="#34A853" d="M14 40h20v-4H14v4z" />
      <path fill="#FBBC05" d="M34 22v14h4a2 2 0 0 0 2-2V13.5L34 22z" />
      <path fill="#C5221F" d="M8 13.5V34a2 2 0 0 0 2 2h4V22L8 13.5z" />
    </svg>
  );
}

export function GoogleCalendarIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <rect width="36" height="36" x="6" y="6" fill="#FFF" rx="4" />
      <path fill="#EA4335" d="M38 6H10a4 4 0 0 0-4 4v7h36v-7a4 4 0 0 0-4-4z" />
      <path fill="#4285F4" d="M6 17h36v21a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V17z" />
      <rect width="28" height="21" x="10" y="17" fill="#FFF" rx="2" />
      <text x="24" y="33" fill="#4285F4" fontFamily="system-ui, sans-serif" fontSize="15" fontWeight="bold" textAnchor="middle">31</text>
      <circle cx="15" cy="11.5" r="2" fill="#FFF" />
      <circle cx="33" cy="11.5" r="2" fill="#FFF" />
    </svg>
  );
}

export function GoogleContactsIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <rect width="36" height="36" x="6" y="6" fill="#1A73E8" rx="7" />
      <path fill="#FFF" d="M24 14a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zm0 14c-6.1 0-12 3.1-12 7v2h24v-2c0-3.9-5.9-7-12-7z" />
      <rect width="5" height="18" x="35" y="15" fill="#FBBC04" rx="1.5" />
      <rect width="5" height="12" x="35" y="21" fill="#34A853" rx="1.5" />
    </svg>
  );
}

export function GoogleDriveIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path fill="#FFBA00" d="M31.2 8.5H16.8L9 22.5l7.2 12.5h14.4l7.2-12.5z" opacity=".01" />
      <path fill="#FFBA00" d="M31.3 8.5H16.7L24 21.2l7.3-12.7z" />
      <path fill="#00AC47" d="M9.2 22.5l7.5 13h14.6L24 22.5H9.2z" />
      <path fill="#0066DA" d="M31.3 35.5l7.5-13-7.5-13-7.3 13 7.3 13z" />
      <path fill="#2684FC" d="M31.3 8.5L24 21.2l7.3 14.3 7.5-13-7.5-14z" />
    </svg>
  );
}

export function TelegramLogo({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <circle cx="24" cy="24" r="20" fill="#229ED9" />
      <path fill="#FFF" d="M34.5 15.5l-4.5 21.2c-.3 1.5-1.2 1.9-2.5 1.2l-6.8-5-3.3 3.2c-.4.4-.7.7-1.4.7l.5-7 12.8-11.6c.6-.5-.1-.8-.8-.3L12.7 27.8l-6.7-2.1c-1.5-.5-1.5-1.5.3-2.2l26.2-10.1c1.2-.4 2.3.3 2 2.1z" />
    </svg>
  );
}

export function ClaudeLogo({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none">
      <circle cx="12" cy="12" r="10" fill="#CC785C" />
      <path
        fill="#FFF"
        d="M13.8 6.5h-3.6l-.7 2.6c-.3 1.1-.9 2.1-1.7 2.9l-2.1 2.1v2.8l2.6-.7c1.1-.3 2.1-.9 2.9-1.7l1.7-1.7v-2.3l1.8 1.8c.8.8 1.8 1.4 2.9 1.7l2.6.7v-2.8l-2.1-2.1c-.8-.8-1.4-1.8-1.7-2.9l-.7-2.6z"
      />
      <circle cx="12" cy="12" r="2.2" fill="#FFF" />
    </svg>
  );
}

export function GitHubLogo({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
    </svg>
  );
}

export function DiscordLogo({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="#5865F2">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.929 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.894.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

export function NotionLogo({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.69c-.42-.326-.98-.7-2.053-.606L3.573 2.156c-.466.046-.56.28-.373.466l1.26 1.586zm.886 4.387v12.269c0 .793.42 1.073 1.26.98l13.916-.84c.84-.047.933-.56.933-1.12V7.613c0-.606-.233-.886-.793-.84l-14.475.84c-.607.047-.84.373-.84.982zm13.402.793c.093.42 0 .84-.42.887l-.98.186v8.444c-.467.28-.98.42-1.493.42-.84 0-1.213-.28-1.913-1.026l-4.433-6.578v6.391l1.4.327c.42.093.467.513.467.886l-3.36.187c-.093-.42 0-.84.42-.887l1.027-.186v-8.257l-1.4-.187c-.42-.047-.466-.467-.466-.84l3.546-.233 4.806 6.997v-6.023l-1.213-.186c-.42-.047-.466-.467-.466-.84l3.64-.187c-.047.373-.093.746-.047 1.144z" />
    </svg>
  );
}

export function SpotifyLogo({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#1DB954" />
      <path fill="#FFF" d="M16.5 15.3c-.2 0-.3 0-.5-.1-2.1-1.3-4.7-1.6-7.8-.9-.3.1-.7-.1-.8-.4-.1-.3.1-.7.4-.8 3.4-.8 6.3-.4 8.7 1 .3.2.4.6.2.9-.1.2-.3.3-.2.3zm1.1-2.4c-.2 0-.4-.1-.6-.2-2.5-1.5-6.2-2-9.1-1.1-.4.1-.8-.1-.9-.5-.1-.4.1-.8.5-.9 3.3-1 7.5-.5 10.3 1.2.4.2.5.7.3 1.1-.2.3-.4.4-.5.4zm.1-2.6c-2.9-1.7-7.8-1.9-10.6-1-.4.1-.9-.1-1-.5-.1-.4.1-.9.5-1 3.3-1 8.6-.8 12 1.2.4.2.5.8.3 1.2-.2.4-.7.5-1.2.1z" />
    </svg>
  );
}

export function PostgreSqlLogo({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <circle cx="24" cy="24" r="20" fill="#336791" />
      <path fill="#FFF" d="M23.9 11c-6.1 0-10.9 4.3-10.9 10.4 0 3.2 1.4 6 3.7 7.9v5.7h3.8v-3.8c1.1.4 2.2.6 3.4.6 6.1 0 10.9-4.3 10.9-10.4S30 11 23.9 11zm-4.8 14.5c-.8 0-1.5-.7-1.5-1.5s.7-1.5 1.5-1.5 1.5.7 1.5 1.5-.7 1.5-1.5 1.5zm9.6 0c-.8 0-1.5-.7-1.5-1.5s.7-1.5 1.5-1.5 1.5.7 1.5 1.5-.7 1.5-1.5 1.5z" />
    </svg>
  );
}

export function CredentialVaultIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" className="fill-emerald-500/15 stroke-emerald-500" />
      <circle cx="12" cy="11" r="2.5" className="stroke-emerald-600 dark:stroke-emerald-400" />
      <path strokeLinecap="round" d="M12 13.5v3" className="stroke-emerald-600 dark:stroke-emerald-400" />
    </svg>
  );
}
