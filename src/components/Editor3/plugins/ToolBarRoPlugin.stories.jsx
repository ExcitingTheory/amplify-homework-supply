import React from "react";
import { ThemeProvider } from "@mui/material/styles";
import AppShell from "../../AppShell";
import UnitContext from "../../../context/unitContext";
import ToolBarRoPlugin from "./ToolBarRoPlugin";

function WorkbookToolbarStory() {
  const context = React.useContext(UnitContext);
  return (
    <ThemeProvider theme={(theme) => ({
      ...theme,
      components: {
        ...theme.components,
        MuiModal: {
          ...theme.components?.MuiModal,
          defaultProps: { ...theme.components?.MuiModal?.defaultProps, disablePortal: false },
        },
      },
    })}>
      <UnitContext.Provider value={{
        ...context,
        unit: {
          ...context.unit,
          id: "biology",
          name: "AI Biology Exercise",
          description: "AI-graded exercise on photosynthesis concepts using text and audio input",
        },
        recentGrades: [{ id: "previous-grade" }],
        finishedQuestions: 2,
        rubric: [{ id: "photosynthesis" }, { id: "chloroplasts" }, { id: "glucose" }],
      }}>
        <AppShell>
          <ToolBarRoPlugin />
        </AppShell>
      </UnitContext.Provider>
    </ThemeProvider>
  );
}

export default {
  title: "✏️ Lesson Editor/Workbook Toolbar",
  component: ToolBarRoPlugin,
  parameters: {
    layout: "fullscreen",
    nextjs: { navigation: { pathname: "/workbook/biology" } },
  },
};

export const Desktop = { render: () => <WorkbookToolbarStory /> };
export const Mobile = {
  ...Desktop,
  parameters: { viewport: { defaultViewport: "mobile1" } },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
export const MobileDark = {
  ...Mobile,
  globals: { ...Mobile.globals, colorScheme: "dark" },
};
