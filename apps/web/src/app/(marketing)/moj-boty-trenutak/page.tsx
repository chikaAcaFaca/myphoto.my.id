import { Metadata } from 'next';
import { BotyContest } from '@/components/meme-wall/boty-contest';

export const metadata: Metadata = {
  title: 'Moj Boty trenutak: pravila i rang lista | MyPhoto MemeWall',
  description:
    'Snimi u Boty aplikaciji kratak video o trenutku kada ti je Boty pomogao u inostranstvu. Glasa se lajkovima na Meme Wall-u, nagrade su Boty Premium paketi.',
};

export default function MojBotyTrenutakPage() {
  return <BotyContest />;
}
