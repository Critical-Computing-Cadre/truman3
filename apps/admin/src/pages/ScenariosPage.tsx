import { useParams } from "@tanstack/react-router";
import { SCENARIOS_FILE } from "@truman3/core";
import { YamlPage } from "../components/YamlPage.tsx";

/** What a study with no scenarios starts from, which does nothing until it's saved. */
const EXAMPLE = `# Scenario tests: a made-up participant does these things, in a world fast-forwarded
# through the study, and each expect says what should be true by then.
# See https://truman-research.org/guide/testing
scenarios:
  - name: Someone replies to their first post
    condition: your-condition-here
    steps:
      - at: "0:01"
        post: Hello, everyone!
      - at: "0:05"
        expect:
          happened: [your-beat-here]
          sees: ["Welcome!"]
`;

/** The short version of the guide, beside the editor. */
function Reference() {
  const row = "align-top";
  return (
    <details className="card p-3 text-sm" open>
      <summary className="cursor-pointer font-medium">How scenarios work</summary>
      <table className="mt-2 w-full text-left text-xs [&_td]:block [&_td]:pt-0 [&_th]:block [&_th]:w-auto [&_th]:pb-0.5 [&_tr]:block [&_tr]:border-t [&_tr]:border-stone-200 [&_tr]:py-1.5">
        <tbody>
          <tr>
            <th className={`${row} w-32 font-mono`}>condition</th>
            <td className={row}>The condition they start in</td>
          </tr>
          <tr>
            <th className={`${row} font-mono`}>at</th>
            <td className={row}>When a step happens, in hours:minutes from when they start</td>
          </tr>
          <tr>
            <th className={`${row} font-mono`}>post, comment</th>
            <td className={row}>
              They write something. A comment needs <code>on</code>: <code>{"{ post: id }"}</code>{" "}
              for one of the study's posts, or <code>{"{ beat: id }"}</code> for what a beat made
            </td>
          </tr>
          <tr>
            <th className={`${row} font-mono`}>like, repost, follow</th>
            <td className={row}>
              They like or repost something, the same as <code>on</code>, or follow someone by
              username
            </td>
          </tr>
          <tr>
            <th className={`${row} font-mono`}>flag, message</th>
            <td className={row}>
              They flag something, the same as <code>on</code>, or send a direct message, with{" "}
              <code>to</code> for who gets it
            </td>
          </tr>
          <tr>
            <th className={`${row} font-mono`}>participants, as</th>
            <td className={row}>
              For a shared world: <code>participants: [ann, cal]</code> puts several people in one,
              and a step's <code>as</code> says which of them it's about
            </td>
          </tr>
          <tr>
            <th className={`${row} font-mono`}>expect</th>
            <td className={row}>
              <code>happened</code> and <code>notHappened</code> for beats and decision points,{" "}
              <code>condition</code>, and <code>sees</code> and <code>doesNotSee</code> for text in
              their feed
            </td>
          </tr>
        </tbody>
      </table>
    </details>
  );
}

/**
 * The study's scenario tests, written in YAML. They run on the server when a version is saved.
 * See ADR 57.
 */
export function ScenariosPage() {
  const { draftId } = useParams({ from: "/drafts/$draftId/scenarios" });
  return (
    <YamlPage
      draftId={draftId}
      file={SCENARIOS_FILE}
      heading="Scenario tests"
      intro={
        <>
          A scenario is a made-up participant who does set things at set times, in a world
          fast-forwarded through the study. Each <code>expect</code> says what should be true by
          then. They run each time you save a version, and the results are beside the version on the
          Studies page, where you can run them again.
        </>
      }
      empty="This study has no scenario tests yet. Here's one to start from, to change to fit your study. Nothing runs until it's saved."
      example={EXAMPLE}
      label="Scenarios"
      saveLabel="Save scenarios"
      reference={<Reference />}
    />
  );
}
