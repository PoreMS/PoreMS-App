from flask_wtf import FlaskForm
from wtforms import StringField, SubmitField, FloatField, SelectField, BooleanField, PasswordField
from wtforms.validators import DataRequired, Email, EqualTo
from app.models import User
