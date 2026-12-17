import { PanelSection } from '../components';
import {
  type NicheAnswers,
  type NichePack,
  type NicheQuestion,
  visibleNicheQuestions,
} from '../../shared/niche-pack-contract';
import { Choices, Question, TextInput } from './business-form-controls';

// Seções do nicho em Configurações: as mesmas perguntas da criação, agrupadas pelo pacote.

const YES_NO = [
  { value: 'yes' as const, label: 'Sim' },
  { value: 'no' as const, label: 'Não' },
];

function NicheField({
  question,
  answers,
  onAnswer,
  divided,
}: {
  question: NicheQuestion;
  answers: NicheAnswers;
  onAnswer: (id: string, value: string | boolean) => void;
  divided: boolean;
}) {
  const id = `niche-${question.id}`;
  const answer = answers[question.id];
  if (question.kind === 'text')
    return (
      <TextInput
        id={id}
        label={question.text}
        value={typeof answer === 'string' ? answer : ''}
        maxLength={600}
        onInput={(value) => onAnswer(question.id, value)}
      />
    );
  if (question.kind === 'yes_no')
    return (
      <Question id={`${id}-group`} title={question.text} divided={divided}>
        <Choices
          name={id}
          value={answer === true ? 'yes' : answer === false ? 'no' : ''}
          options={YES_NO}
          onChange={(value) => onAnswer(question.id, value === 'yes')}
        />
      </Question>
    );
  return (
    <Question id={`${id}-group`} title={question.text} divided={divided}>
      <Choices
        name={id}
        value={typeof answer === 'string' ? answer : ''}
        options={[...(question.options ?? [])]}
        onChange={(value) => onAnswer(question.id, value)}
      />
    </Question>
  );
}

export function BusinessNicheSections({
  pack,
  answers,
  onChange,
}: {
  pack: NichePack;
  answers: NicheAnswers;
  onChange: (answers: NicheAnswers) => void;
}) {
  const visible = new Set(visibleNicheQuestions(pack, answers).map((question) => question.id));
  const onAnswer = (id: string, value: string | boolean) => onChange({ ...answers, [id]: value });
  return (
    <>
      {pack.settingsSections.map((section) => {
        const questions = section.questions
          .map((id) => pack.questions.find((question) => question.id === id))
          .filter((question): question is NicheQuestion =>
            Boolean(question && visible.has(question.id)),
          );
        if (!questions.length) return null;
        return (
          <PanelSection
            key={section.id}
            title={section.title}
            data-business-card={`niche-${section.id}`}
            data-niche-section={section.id}
          >
            <div class="flex flex-col gap-5">
              {questions.map((question, index) => (
                <NicheField
                  key={question.id}
                  question={question}
                  answers={answers}
                  onAnswer={onAnswer}
                  divided={index > 0}
                />
              ))}
            </div>
          </PanelSection>
        );
      })}
    </>
  );
}
