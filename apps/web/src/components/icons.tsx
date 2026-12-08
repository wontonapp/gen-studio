import { forwardRef } from 'react'
import type { KubaiIconComponent, KubaiIconProps } from 'kubai-icons-react'
import * as Meaning from 'kubai-icons-react'
import * as Line from 'kubai-icons-react/line'

export type IconComponent = KubaiIconComponent
export type IconProps = KubaiIconProps

/** Meaningful marks: layered colour, motion follows the button/row. */
function mark(Component: KubaiIconComponent): KubaiIconComponent {
  const Icon = forwardRef<SVGSVGElement, KubaiIconProps>((props, ref) => <Component ref={ref} trigger="parent" variant="color" defaultActive {...props} />)
  Icon.displayName = Component.displayName
  return Icon as KubaiIconComponent
}

/** Small controls: inherit the text colour, same family stroke. */
function control(Component: KubaiIconComponent): KubaiIconComponent {
  const Icon = forwardRef<SVGSVGElement, KubaiIconProps>((props, ref) => <Component ref={ref} trigger="parent" strokeWidth={1.75} {...props} />)
  Icon.displayName = Component.displayName
  return Icon as KubaiIconComponent
}

export const Image = mark(Meaning.Image)
export const Video = mark(Meaning.Video)
export const Clapperboard = mark(Meaning.Clapperboard)
export const Music = mark(Meaning.Music)
export const Maximize = mark(Meaning.Maximize)
export const History = mark(Meaning.History)
export const Sparkles = mark(Meaning.Sparkles)
export const KeyRound = mark(Meaning.KeyRound)
export const ImagePlus = mark(Meaning.ImagePlus)
export const FileAudio = mark(Meaning.FileAudio)
export const FileVideo = mark(Meaning.FileVideo)
export const File = mark(Meaning.File)

export const Sun = control(Line.Sun)
export const Moon = control(Line.Moon)
export const SunMoon = control(Line.SunMoon)
export const Monitor = control(Line.Monitor)
export const ChevronDown = control(Line.ChevronDown)
export const ArrowLeft = control(Line.ArrowLeft)
export const X = control(Line.X)
export const Search = control(Line.Search)
export const Download = control(Line.Download)
export const RotateCcw = control(Line.RotateCcw)
export const Trash = control(Line.Trash)
export const Play = control(Line.Play)
export const Pause = control(Line.Pause)
export const AudioWaveform = control(Line.AudioWaveform)
export const Plus = control(Line.Plus)
export const PictureInPicture = control(Line.Image)
export const Check = control(Line.Check)
export const MoreHorizontal = control(Line.MoreHorizontal)
