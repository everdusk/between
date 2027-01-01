export const goals = {
  situation: "Разобраться в конкретной ситуации",
  self: "Лучше понять себя и свои реакции",
  stress: "Справляться с тревогой и стрессом",
  listen: "Выговориться",
  diary: "Отслеживать своё состояние",
  look: "Просто посмотреть, как это работает",
} as const;
export type IntakeGoal = keyof typeof goals;
export function isGoal(key?: string): key is IntakeGoal {
  return !!key && Object.hasOwn(goals, key);
}

// Private cohort signal only. Never use distress intensity to estimate demand.
export function hasRecurringSignal(text: string) {
  const signals = /(?<!\p{L})(?:из раза в раз|снова и снова|кажд(?:ый день|ую неделю|ый месяц|ое утро|ый вечер|ую ночь|ый раз)|регулярно|постоянно|всё время|все время|не первый раз|опять одно и то же)(?!\p{L})/giu;
  return Array.from(text.matchAll(signals)).some(match =>
    !/(?<!\p{L})не\s+$/iu.test(text.slice(0, match.index)));
}
