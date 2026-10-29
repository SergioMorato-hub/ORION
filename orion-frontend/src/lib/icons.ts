import {
  BookOpen,
  Brain,
  Droplet,
  Dumbbell,
  Footprints,
  GraduationCap,
  Moon,
  Target,
  type LucideIcon,
} from 'lucide-react';

export const HABIT_ICONS: Record<string, LucideIcon> = {
  Droplet,
  BookOpen,
  Dumbbell,
  Brain,
  Footprints,
  GraduationCap,
  Moon,
  Target,
};

export const iconOf = (name: string): LucideIcon => HABIT_ICONS[name] ?? Target;