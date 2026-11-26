import { HeadingNode, QuoteNode } from "@lexical/rich-text";
import { ListNode, ListItemNode } from "@lexical/list";
import { CodeNode, CodeHighlightNode } from "@lexical/code";
import { LinkNode, AutoLinkNode } from "@lexical/link";
import { HorizontalRuleNode } from "@lexical/extension";
import { HashtagNode } from "@lexical/hashtag";
import { TableCellNode, TableNode, TableRowNode } from "@lexical/table";
import {
  AIContentSuggestionNode,
  AILoadingNode,
  AnswerNode,
  ArmorEditorNode,
  AutocompleteNode,
  CallResponseNode,
  CustomAINode,
  CustomAnswerNode,
  FileMetadataNode,
  ImageNode,
  MeaningAssociationNode,
  PdfViewerNode,
  PlaylistNode,
  QuizNode,
  YouTubeNode,
} from "./nodes/server-nodes";
import { WordBlockNode } from "./nodes/WordBlockNode";
import { LayoutContainerNode } from "./components/LayoutContainerNode";
import { LayoutItemNode } from "./components/LayoutItemNode";

export const headlessNodes: any[] = [
  HeadingNode,
  ListNode,
  ListItemNode,
  QuoteNode,
  HashtagNode,
  TableNode,
  TableRowNode,
  TableCellNode,
  HorizontalRuleNode,
  CodeNode,
  CodeHighlightNode,
  LinkNode,
  AutoLinkNode,
  YouTubeNode,
  WordBlockNode,
  MeaningAssociationNode,
  AutocompleteNode,
  AIContentSuggestionNode,
  AILoadingNode,
  ImageNode,
  QuizNode,
  PlaylistNode,
  PdfViewerNode,
  LayoutContainerNode,
  LayoutItemNode,
  AnswerNode,
  CustomAnswerNode,
  CustomAINode,
  ArmorEditorNode,
  FileMetadataNode,
  CallResponseNode,
];
