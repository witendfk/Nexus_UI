/** 标准组件 renderMap：Basic Catalog 当前已实现的 17 个组件。 */
import type { RenderMap } from '../types/index.js';
import { AudioPlayer } from './AudioPlayer.js';
import { Button } from './Button.js';
import { CheckBox } from './CheckBox.js';
import { ChoicePicker } from './ChoicePicker.js';
import { DateTimeInput } from './DateTimeInput.js';
import { Card } from './Card.js';
import { Column } from './Column.js';
import { Divider } from './Divider.js';
import { Icon } from './Icon.js';
import { Image } from './Image.js';
import { List } from './List.js';
import { Row } from './Row.js';
import { Slider } from './Slider.js';
import { Tabs } from './Tabs.js';
import { Text } from './Text.js';
import { TextField } from './TextField.js';
import { Video } from './Video.js';

export const standardRenderMap: RenderMap = {
  Text,
  TextField,
  CheckBox,
  ChoicePicker,
  DateTimeInput,
  Slider,
  Button,
  Column,
  Row,
  List,
  Tabs,
  Image,
  Card,
  Icon,
  Divider,
  Video,
  AudioPlayer,
};
export {
  AudioPlayer,
  Button,
  Card,
  CheckBox,
  ChoicePicker,
  DateTimeInput,
  Slider,
  Column,
  Divider,
  Icon,
  Image,
  List,
  Row,
  Tabs,
  Text,
  TextField,
  Video,
};
