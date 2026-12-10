import Image from "next/image";
import type { PublicProfile, PublicTeamDirectory } from "@/lib/cms/team-directory";
import { teamPhotoSrc } from "@/lib/media";
import { initials } from "@/lib/team-directory";

/**
 * Leadership & Team Directory (public /team): "Higher Authorities" first — larger portrait cards on
 * an accent frame — then "Ashwamedh Team", a heading per category with compact cards. Every photo
 * sits in the same 4 : 5 frame (object-cover); a profile without an authorized photo shows a
 * neutral monogram, never a stock face. Only exact Storage team URLs are rendered (src/lib/media.ts).
 * No personal contact details. Sections without profiles are left out.
 */

function Portrait({ profile, sizes }: { profile: PublicProfile; sizes: string }) {
  const src = teamPhotoSrc(profile.photo?.src ?? null);
  return (
    <div className="relative aspect-[4/5] w-full overflow-hidden bg-surface-2">
      {src ? (
        <Image
          src={src}
          alt={profile.photo?.alt ?? ""}
          fill
          sizes={sizes}
          className="object-cover object-top"
        />
      ) : (
        <span
          aria-hidden
          data-testid="monogram"
          className="flex size-full items-center justify-center type-h2 text-fg-muted"
        >
          {initials(profile.name)}
        </span>
      )}
    </div>
  );
}

function AuthorityCard({ profile }: { profile: PublicProfile }) {
  return (
    <li>
      <article className="flex h-full flex-col overflow-hidden rounded-xl border border-accent/45 bg-surface">
        <Portrait
          profile={profile}
          sizes="(min-width: 1024px) 280px, (min-width: 640px) 45vw, 90vw"
        />
        <div className="flex flex-1 flex-col border-t-2 border-accent px-5 py-4">
          <h3 className="type-h3 text-fg normal-case">{profile.name}</h3>
          <p className="mt-1 type-label text-accent">{profile.designation}</p>
          <p className="mt-0.5 type-meta text-fg-muted">{profile.affiliation}</p>
          {profile.description && (
            <p className="mt-3 type-body-sm text-fg-secondary">{profile.description}</p>
          )}
        </div>
      </article>
    </li>
  );
}

function TeamCard({ profile }: { profile: PublicProfile }) {
  return (
    <li>
      <article className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface">
        <Portrait
          profile={profile}
          sizes="(min-width: 1024px) 200px, (min-width: 640px) 30vw, 45vw"
        />
        <div className="flex flex-1 flex-col px-4 py-3">
          <h4 className="type-title text-fg normal-case">{profile.name}</h4>
          <p className="mt-1 type-meta text-fg-muted">{profile.designation}</p>
          {profile.description && (
            <p className="mt-2 type-body-sm text-fg-secondary">{profile.description}</p>
          )}
        </div>
      </article>
    </li>
  );
}

export function TeamDirectory({ directory }: { directory: PublicTeamDirectory }) {
  const { authorities, teamGroups } = directory;
  return (
    <div className="flex flex-col gap-16">
      {authorities.length > 0 && (
        <section aria-labelledby="higher-authorities" data-vertical="brand">
          <h2 id="higher-authorities" className="type-h2 text-accent">
            Higher Authorities
          </h2>
          <ul className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {authorities.map((profile) => (
              <AuthorityCard key={profile.id} profile={profile} />
            ))}
          </ul>
        </section>
      )}
      {teamGroups.length > 0 && (
        <section aria-labelledby="ashwamedh-team">
          <h2 id="ashwamedh-team" className="type-h2 text-fg">
            Ashwamedh Team
          </h2>
          <div className="mt-6 flex flex-col gap-10">
            {teamGroups.map((group, i) => (
              <section key={group.label} aria-labelledby={`team-group-${i}`}>
                <h3 id={`team-group-${i}`} className="type-title text-fg-secondary">
                  {group.label}
                </h3>
                <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  {group.members.map((profile) => (
                    <TeamCard key={profile.id} profile={profile} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
