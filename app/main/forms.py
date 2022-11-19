from flask import request
from flask_wtf import FlaskForm
from wtforms import StringField, PasswordField, SubmitField, SelectField, FloatField
from wtforms.validators import DataRequired, Email, EqualTo, Optional
from app.models import User


class ProfileForm(FlaskForm):
    first_name = StringField('First Name', validators=[DataRequired()])
    last_name = StringField('Last Name', validators=[DataRequired()])
    email = StringField('Email', validators=[DataRequired(), Email()])
    password = PasswordField('Password')
    password2 = PasswordField('Repeat Password', validators=[EqualTo('password')])
    submit = SubmitField('Submit')

class PoreMSForm(FlaskForm):
    structure = SelectField("Select pore structure", coerce=int)
    dim_x = FloatField("Sturcture x-dimensions length")
    dim_y = FloatField("Sturcture y-dimensions length")
    dim_z = FloatField("Sturcture z-dimensions length")
    volume = SelectField("Select pore type", coerce=int)
    diameter = FloatField("Pore diameter")
    direction = SelectField("Select drilling direction", coerce=int)
    reservoir = FloatField("Reservoir length (leave 0 for an infinite pore)", validators=[Optional()])
    hydro_in = FloatField("Interior hydroxilation degree (μmol m⁻²)", validators=[Optional()])
    hydro_ex = FloatField("Exterior hydroxilation degree (μmol m⁻²)", validators=[Optional()])
    submit = SubmitField('Submit')

class DownloadForm(FlaskForm):
    download = SubmitField('Download')
