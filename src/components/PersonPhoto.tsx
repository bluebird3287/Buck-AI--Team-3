import React, { useState } from 'react';

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .filter((c) => /[a-z]/i.test(c))
    .slice(0, 2)
    .join('')
    .toUpperCase();

// A professor's or advisor's photo (src/lib/facultyPhoto.ts, advisors.photo_url); initials when there isn't one or it fails to load.
export const PersonPhoto: React.FC<{ name: string; url: string | null; size?: 'sm' | 'md' | 'lg' }> = ({ name, url, size = 'md' }) => {
  const [failed, setFailed] = useState(false);
  const box = size === 'sm' ? 'w-8 h-8 text-[10px]' : size === 'lg' ? 'w-14 h-14 text-sm' : 'w-11 h-11 text-xs';
  if (url && !failed)
    return (
      <img
        src={url}
        alt={`Photo of ${name}`}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${box} rounded-full object-cover object-top border border-gray-200 shrink-0 bg-gray-100`}
      />
    );
  return (
    <div className={`${box} rounded-full bg-gray-100 border border-gray-200 text-gray-600 font-bold flex items-center justify-center shrink-0`} aria-hidden>
      {initialsOf(name)}
    </div>
  );
};
